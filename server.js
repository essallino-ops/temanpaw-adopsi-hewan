// Server utama TemanPaw: API, autentikasi, validasi, pengelolaan data, dan file statis.
import http from 'node:http';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createHash,
    randomBytes,
    randomUUID,
    scryptSync,
    timingSafeEqual,
} from 'node:crypto';
import { all, get, initializeDatabase, pool, run } from './database.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');
const uploadDir = path.join(publicDir, 'uploads');

// Siapkan folder foto dan tabel MySQL sebelum server menerima permintaan.
await mkdir(uploadDir, { recursive: true });
await initializeDatabase();

// Jenis hewan yang boleh disimpan pada katalog.
const supportedPetTypes = [
    'Kucing', 'Anjing', 'Kelinci', 'Burung', 'Hamster', 'Marmut', 'Kura-kura', 'Lainnya',
];

// Tipe konten untuk mengirim halaman, stylesheet, script, dan foto ke browser.
const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
};

// Query bersama untuk memeriksa sesi login dan mengambil profil pengguna.
const findSession = `
    SELECT user_id, csrf, expires_at
    FROM sessions
    WHERE token_hash = ?
`;
const findUser = `
    SELECT id, name, email, role
    FROM users
    WHERE id = ?
`;
const loginAttempts = new Map();
const hashToken = token => createHash('sha256').update(token).digest('hex');

// Mengirim jawaban API dalam format JSON dengan header keamanan dan cache yang sesuai.
function sendJson(response, status, value, headers = {}) {
    response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...headers,
    });
    response.end(JSON.stringify(value));
}

// Menyimpan token sesi di cookie HttpOnly agar tidak bisa dibaca JavaScript browser.
function setSessionCookie(response, token, maxAge) {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    response.setHeader(
        'Set-Cookie',
        `temanpaw_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`,
    );
}

// Memvalidasi cookie sesi dan mengembalikan akun yang sedang login.
async function getAuth(request) {
    const cookie = (request.headers.cookie || '')
        .split(';')
        .map(value => value.trim())
        .find(value => value.startsWith('temanpaw_session='));
    const token = cookie?.slice('temanpaw_session='.length);

    if (!token) return null;

    const tokenHash = hashToken(token);
    const session = await get(findSession, [tokenHash]);
    if (!session || session.expires_at < Date.now()) {
        await run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
        return null;
    }

    const user = await get(findUser, [session.user_id]);
    if (!user) return null;

    return {
        ...user,
        csrf: session.csrf,
        token,
    };
}

// Membaca JSON dari permintaan dan membatasi ukuran data yang diterima server.
async function readJson(request, maxBytes = 16_000) {
    const chunks = [];
    let totalBytes = 0;

    for await (const chunk of request) {
        totalBytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
        if (totalBytes > maxBytes) {
            throw Object.assign(new Error('The submitted data is too large.'), { status: 413 });
        }
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    try {
        const raw = Buffer.concat(chunks).toString('utf8');
        return raw ? JSON.parse(raw) : {};
    } catch {
        throw Object.assign(new Error('Invalid data format.'), { status: 400 });
    }
}

// Menolak permintaan jika pengguna belum login atau tidak punya peran yang diperlukan.
function requireAuth(auth, role) {
    if (!auth) {
        throw Object.assign(new Error('Please sign in first.'), { status: 401 });
    }
    if (role && auth.role !== role) {
        throw Object.assign(new Error('This area is for admins only.'), { status: 403 });
    }
}

// Memastikan perubahan data berasal dari sesi yang sah, bukan permintaan lintas situs.
function requireCsrf(request, auth) {
    if (!auth || request.headers['x-csrf-token'] !== auth.csrf) {
        throw Object.assign(
            new Error('Your session is no longer valid. Refresh the page and try again.'),
            { status: 403 },
        );
    }
}

// Merapikan dan memeriksa format email sebelum dipakai untuk login atau pendaftaran.
function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

// Membuat token sesi acak; yang disimpan di database hanya hash token tersebut.
async function createSession(userId) {
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;

    await run(`
        INSERT INTO sessions (token_hash, user_id, csrf, expires_at)
        VALUES (?, ?, ?, ?)
    `, [hashToken(token), userId, csrf, expiresAt]);

    return { token, csrf };
}

// Memvalidasi data pendaftaran, menyimpan akun baru, lalu langsung membuat sesi login.
async function registerUser(data, response) {
    const name = String(data.name || '').trim();
    const email = normalizeEmail(data.email);
    const password = String(data.password || '');

    if (
        name.length < 2
        || name.length > 80
        || !isValidEmail(email)
        || password.length < 10
        || password.length > 200
    ) {
        return sendJson(response, 400, {
            error: 'Enter a valid name and email. Passwords must be 10–200 characters.',
        });
    }

    const salt = randomBytes(16).toString('hex');
    const passwordHash = scryptSync(password, salt, 64).toString('hex');

    try {
        await run(`
            INSERT INTO users (name, email, password_hash)
            VALUES (?, ?, ?)
        `, [name, email, `${salt}:${passwordHash}`]);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return sendJson(response, 409, { error: 'This email is already registered.' });
        }
        throw error;
    }

    const user = await get(findUser.replace('WHERE id = ?', 'WHERE email = ?'), [email]);
    const session = await createSession(user.id);
    setSessionCookie(response, session.token, 604800);

    return sendJson(response, 201, { user, csrf: session.csrf });
}

// Memeriksa kata sandi dan membatasi percobaan login berulang dari alamat yang sama.
async function loginUser(data, request, response) {
    const ip = request.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const attempt = loginAttempts.get(ip) || { count: 0, start: now };

    if (now - attempt.start > 600_000) {
        attempt.count = 0;
        attempt.start = now;
    }
    if (attempt.count >= 10) {
        return sendJson(response, 429, {
            error: 'Too many attempts. Please try again in a few minutes.',
        });
    }

    const email = normalizeEmail(data.email);
    const user = await get('SELECT * FROM users WHERE email = ?', [email]);
    let validPassword = false;

    if (user) {
        const [salt, storedHash] = user.password_hash.split(':');
        const submittedHash = scryptSync(String(data.password || ''), salt, 64);
        validPassword = timingSafeEqual(submittedHash, Buffer.from(storedHash, 'hex'));
    }

    if (!validPassword) {
        attempt.count += 1;
        loginAttempts.set(ip, attempt);
        return sendJson(response, 401, { error: 'Email or password is incorrect.' });
    }

    loginAttempts.delete(ip);
    await run('DELETE FROM sessions WHERE expires_at < ?', [now]);

    const session = await createSession(user.id);
    setSessionCookie(response, session.token, 604800);

    return sendJson(response, 200, {
        user: await get(findUser, [user.id]),
        csrf: session.csrf,
    });
}

// Mencari dan memfilter katalog hewan berdasarkan kata kunci, jenis, kota, dan status.
async function listPets(url) {
    const search = (url.searchParams.get('q') || '').slice(0, 80);
    const type = url.searchParams.get('type') || '';
    const location = url.searchParams.get('location') || '';
    let sql = 'SELECT * FROM pets WHERE archived_at IS NULL';
    const values = [];

    if (search) {
        sql += ' AND (name LIKE ? OR breed LIKE ? OR type LIKE ?)';
        values.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (type) {
        sql += ' AND type = ?';
        values.push(type);
    }
    if (location) {
        sql += ' AND location = ?';
        values.push(location);
    }
    if (url.searchParams.get('all') !== '1') {
        sql += " AND status = 'Tersedia'";
    }

    return all(`${sql} ORDER BY created_at DESC, id`, values);
}

// Memvalidasi jawaban adopter, menyimpan pengajuan, lalu menandai hewan sedang diproses.
async function createApplication(data, auth, response) {
    requireAuth(auth);
    const petId = Number(data.petId);
    const message = String(data.message || '').trim();
    const aloneTime = String(data.aloneTime || '');
    const otherPets = String(data.otherPets || '').trim();
    const homeSetup = String(data.homeSetup || '').trim();
    const vetPlan = String(data.vetPlan || '').trim();
    const householdAgreed = data.householdAgreed === 'on' || data.householdAgreed === true;

    if (
        !Number.isInteger(petId)
        || message.length < 15
        || message.length > 2000
        || !['Under 2 hours', '2–4 hours', '4–8 hours', 'More than 8 hours'].includes(aloneTime)
        || otherPets.length < 2
        || otherPets.length > 800
        || homeSetup.length < 10
        || homeSetup.length > 800
        || vetPlan.length < 10
        || vetPlan.length > 800
        || !householdAgreed
    ) {
        return sendJson(response, 400, {
            error: 'Please complete each adoption question and confirm your household is ready.',
        });
    }

    const pet = await get(`
        SELECT id FROM pets
        WHERE id = ? AND status = 'Tersedia' AND archived_at IS NULL
    `, [petId]);
    if (!pet) {
        return sendJson(response, 404, { error: 'This pet is no longer available.' });
    }

    try {
        await run(`
            INSERT INTO applications (
                user_id, pet_id, message, alone_time, other_pets,
                home_setup, vet_plan, household_agreed
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            auth.id,
            petId,
            message,
            aloneTime,
            otherPets,
            homeSetup,
            vetPlan,
            1,
        ]);
        await run("UPDATE pets SET status = 'Dalam proses' WHERE id = ?", [petId]);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return sendJson(response, 409, {
                error: 'You have already applied to adopt this pet.',
            });
        }
        throw error;
    }

    return sendJson(response, 201, { ok: true });
}

// Memeriksa format dan ukuran foto sebelum menyimpan file dengan nama acak.
async function storePetPhoto(dataUrl) {
    if (!dataUrl) return null;

    if (typeof dataUrl !== 'string') {
        throw Object.assign(new Error('Invalid photo format.'), { status: 400 });
    }

    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) {
        throw Object.assign(
            new Error('Choose a valid JPEG, PNG, or WebP photo.'),
            { status: 400 },
        );
    }

    const [, mimeType, encoded] = match;
    const image = Buffer.from(encoded, 'base64');
    if (
        image.length === 0
        || image.length > 5 * 1024 * 1024
        || image.toString('base64') !== encoded
    ) {
        throw Object.assign(
            new Error('The photo must be 5 MB or smaller.'),
            { status: 400 },
        );
    }

    const isPng = image.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    const isJpeg = image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
    const isWebp = image.toString('ascii', 0, 4) === 'RIFF'
        && image.toString('ascii', 8, 12) === 'WEBP';

    const extension = isPng && mimeType === 'image/png'
        ? '.png'
        : isJpeg && mimeType === 'image/jpeg'
            ? '.jpg'
            : isWebp && mimeType === 'image/webp'
                ? '.webp'
                : null;

    if (!extension) {
        throw Object.assign(
            new Error('The file contents do not match the selected image type.'),
            { status: 400 },
        );
    }

    const filename = `${randomUUID()}${extension}`;
    await writeFile(path.join(uploadDir, filename), image, { flag: 'wx' });
    return `/uploads/${filename}`;
}

// Menghapus foto lama hanya jika lokasinya sesuai folder upload aplikasi.
async function removePetPhoto(photoPath) {
    if (!photoPath || !/^\/uploads\/[\da-f-]+\.(?:jpg|png|webp)$/.test(photoPath)) {
        return;
    }

    try {
        await unlink(path.join(uploadDir, path.basename(photoPath)));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
}

// Menambahkan profil hewan baru ke katalog admin, termasuk foto jika diberikan.
async function addPet(data, response) {
    const values = [
        String(data.name || '').trim(),
        String(data.type || ''),
        String(data.breed || '').trim(),
        String(data.age || '').trim(),
        String(data.sex || ''),
        String(data.location || ''),
        String(data.emoji || '🐾'),
        String(data.color || '#e9f2eb'),
        String(data.description || '').trim(),
    ];

    if (
        values[0].length < 2
        || !supportedPetTypes.includes(values[1])
        || values.slice(2, 6).some(value => !value)
        || values[8].length < 10
        || values[8].length > 1200
    ) {
        return sendJson(response, 400, { error: 'Please complete the pet details.' });
    }

    const photoPath = await storePetPhoto(data.photoData);

    await run(`
        INSERT INTO pets (
            name, type, breed, age, sex, location, emoji, color, description, photo_path
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [...values, photoPath]);

    return sendJson(response, 201, { ok: true });
}

// Memperbarui data hewan dan mengganti atau menghapus fotonya bila diminta.
async function updatePet(petId, data, response) {
    const values = [
        String(data.name || '').trim(),
        String(data.type || ''),
        String(data.breed || '').trim(),
        String(data.age || '').trim(),
        String(data.sex || ''),
        String(data.location || ''),
        String(data.emoji || '🐾'),
        String(data.color || '#e9f2eb'),
        String(data.description || '').trim(),
    ];

    if (
        values[0].length < 2
        || values[0].length > 80
        || !supportedPetTypes.includes(values[1])
        || !values[2]
        || values[2].length > 80
        || !values[3]
        || values[3].length > 40
        || !['Betina', 'Jantan'].includes(values[4])
        || !['Jakarta', 'Bandung', 'Yogyakarta'].includes(values[5])
        || values[6].length > 8
        || !/^#[0-9a-fA-F]{6}$/.test(values[7])
        || values[8].length < 10
        || values[8].length > 1200
    ) {
        return sendJson(response, 400, { error: 'Please check the pet details.' });
    }

    const existingPet = await get('SELECT photo_path FROM pets WHERE id = ?', [petId]);
    if (!existingPet) {
        return sendJson(response, 404, { error: 'Pet not found.' });
    }

    const newPhotoPath = data.removePhoto === true
        ? null
        : data.photoData
            ? await storePetPhoto(data.photoData)
            : existingPet.photo_path;

    const result = await run(`
        UPDATE pets
        SET name = ?, type = ?, breed = ?, age = ?, sex = ?,
            location = ?, emoji = ?, color = ?, description = ?, photo_path = ?
        WHERE id = ?
    `, [...values, newPhotoPath, petId]);

    if (result.affectedRows === 0) {
        return sendJson(response, 404, { error: 'Pet not found.' });
    }

    if (existingPet.photo_path !== newPhotoPath) {
        await removePetPhoto(existingPet.photo_path);
    }

    return sendJson(response, 200, { ok: true });
}

// Menghapus hewan; jika ada riwayat pengajuan, data diarsipkan agar relasi tetap utuh.
async function deletePet(petId, response) {
    const pet = await get('SELECT id, photo_path FROM pets WHERE id = ?', [petId]);
    if (!pet) {
        return sendJson(response, 404, { error: 'Pet not found.' });
    }

    const hasApplications = await get(`
        SELECT 1 FROM applications
        WHERE pet_id = ?
        LIMIT 1
    `, [petId]);

    if (hasApplications) {
        await run(`
            UPDATE pets SET archived_at = CURRENT_TIMESTAMP WHERE id = ?
        `, [petId]);
        return sendJson(response, 200, { ok: true, archived: true });
    }

    await run('DELETE FROM pets WHERE id = ?', [petId]);
    await removePetPhoto(pet.photo_path);
    return sendJson(response, 200, { ok: true });
}

// Menerima keputusan admin: menyetujui, menolak, atau meminta informasi tambahan.
async function decideApplication(route, data, response) {
    const applicationId = Number(route.split('/')[4]);
    const status = data.status;
    const reviewNote = String(data.reviewNote || '').trim();

    if (!['Disetujui', 'Ditolak', 'Perlu informasi'].includes(status)) {
        return sendJson(response, 400, { error: 'Invalid application status.' });
    }
    if (status === 'Perlu informasi' && (reviewNote.length < 5 || reviewNote.length > 1000)) {
        return sendJson(response, 400, {
            error: 'Write a short question or explanation before requesting more information.',
        });
    }

    const application = await get(`
        SELECT pet_id, status
        FROM applications
        WHERE id = ?
    `, [applicationId]);

    if (!application) {
        return sendJson(response, 404, { error: 'Application not found.' });
    }
    if (application.status !== 'Menunggu') {
        return sendJson(response, 409, { error: 'This application has already been reviewed.' });
    }

    await run(`
        UPDATE applications
        SET status = ?,
            review_note = CASE WHEN ? = 'Perlu informasi' THEN ? ELSE review_note END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
    `, [status, status, reviewNote, applicationId]);

    const petStatus = status === 'Disetujui'
        ? 'Diadopsi'
        : status === 'Ditolak' ? 'Tersedia' : 'Dalam proses';
    await run('UPDATE pets SET status = ? WHERE id = ?', [petStatus, application.pet_id]);

    return sendJson(response, 200, { ok: true });
}

// Mengirim statistik dashboard, daftar pengajuan, dan katalog hewan kepada admin.
async function adminSummary(response) {
    const count = async sql => Number((await get(sql)).count);
    const [available, pending, adopted, declined, applications, pets] = await Promise.all([
        count("SELECT COUNT(*) AS count FROM pets WHERE status = 'Tersedia' AND archived_at IS NULL"),
        count("SELECT COUNT(*) AS count FROM applications WHERE status = 'Menunggu'"),
        count("SELECT COUNT(*) AS count FROM applications WHERE status = 'Disetujui'"),
        count("SELECT COUNT(*) AS count FROM applications WHERE status = 'Ditolak'"),
        all(`
            SELECT
                applications.id,
                applications.status,
                applications.message,
                applications.alone_time,
                applications.other_pets,
                applications.home_setup,
                applications.vet_plan,
                applications.household_agreed,
                applications.review_note,
                applications.adopter_response,
                applications.created_at,
                users.name AS user_name,
                users.email,
                pets.name AS pet_name,
                pets.type
            FROM applications
            JOIN users ON users.id = applications.user_id
            JOIN pets ON pets.id = applications.pet_id
            ORDER BY applications.id DESC
        `),
        all('SELECT * FROM pets WHERE archived_at IS NULL ORDER BY id DESC'),
    ]);

    return sendJson(response, 200, {
        stats: {
            available, pending, adopted, declined,
        },
        applications,
        pets,
    });
}

// Pengarah seluruh endpoint API; di sini pemeriksaan sesi, CSRF, dan hak akses diterapkan.
async function handleApi(request, response, url) {
    const { pathname: route } = url;
    const auth = await getAuth(request);
    if (route.startsWith('/api/admin/')) {
        requireAuth(auth, 'admin');
        requireCsrf(request, auth);
    }

    const hasBody = request.method === 'POST' || request.method === 'PATCH';
    const supportsPhoto = route === '/api/admin/pets'
        || /^\/api\/admin\/pets\/\d+$/.test(route);
    const data = hasBody
        ? await readJson(request, supportsPhoto ? 7_200_000 : 16_000)
        : {};

    // Rute publik dan autentikasi.
    if (request.method === 'GET' && route === '/api/me') {
        const user = auth
            ? { id: auth.id, name: auth.name, email: auth.email, role: auth.role }
            : null;
        return sendJson(response, 200, { user, csrf: auth?.csrf || null });
    }

    if (request.method === 'POST' && route === '/api/register') {
        return registerUser(data, response);
    }
    if (request.method === 'POST' && route === '/api/login') {
        return loginUser(data, request, response);
    }
    if (request.method === 'POST' && route === '/api/logout') {
        requireAuth(auth);
        requireCsrf(request, auth);
        await run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(auth.token)]);
        setSessionCookie(response, '', 0);
        return sendJson(response, 200, { ok: true });
    }

    // Rute katalog, pengajuan adopter, dan review.
    if (request.method === 'GET' && route === '/api/pets') {
        return sendJson(response, 200, { pets: await listPets(url) });
    }
    if (request.method === 'GET' && route === '/api/reviews') {
        const reviews = await all(`
            SELECT reviews.id, reviews.rating, reviews.story,
                reviews.created_at, users.name
            FROM reviews
            JOIN users ON users.id = reviews.user_id
            ORDER BY reviews.id DESC
            LIMIT 30
        `);
        return sendJson(response, 200, { reviews });
    }
    if (request.method === 'POST' && route === '/api/applications') {
        requireCsrf(request, auth);
        return createApplication(data, auth, response);
    }
    if (request.method === 'GET' && route === '/api/my/applications') {
        requireAuth(auth);
        const applications = await all(`
            SELECT
                applications.id,
                applications.status,
                applications.message,
                applications.alone_time,
                applications.other_pets,
                applications.home_setup,
                applications.vet_plan,
                applications.household_agreed,
                applications.review_note,
                applications.adopter_response,
                applications.created_at,
                pets.name AS pet_name,
                pets.type,
                pets.emoji
            FROM applications
            JOIN pets ON pets.id = applications.pet_id
            WHERE applications.user_id = ?
            ORDER BY applications.id DESC
        `, [auth.id]);
        return sendJson(response, 200, { applications });
    }
    const applicationResponseRoute = route.match(/^\/api\/my\/applications\/(\d+)\/respond$/);
    if (request.method === 'POST' && applicationResponseRoute) {
        requireAuth(auth);
        requireCsrf(request, auth);

        const adopterResponse = String(data.adopterResponse || '').trim();
        if (adopterResponse.length < 5 || adopterResponse.length > 1200) {
            return sendJson(response, 400, {
                error: 'Please write a response between 5 and 1,200 characters.',
            });
        }

        const applicationId = Number(applicationResponseRoute[1]);
        const application = await get(`
            SELECT status FROM applications WHERE id = ? AND user_id = ?
        `, [applicationId, auth.id]);
        if (!application) {
            return sendJson(response, 404, { error: 'Application not found.' });
        }
        if (application.status !== 'Perlu informasi') {
            return sendJson(response, 409, {
                error: 'This application is not waiting for an adopter response.',
            });
        }

        await run(`
            UPDATE applications
            SET adopter_response = ?, status = 'Menunggu', updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND user_id = ?
        `, [adopterResponse, applicationId, auth.id]);
        return sendJson(response, 200, { ok: true });
    }
    if (request.method === 'POST' && route === '/api/reviews') {
        requireAuth(auth);
        requireCsrf(request, auth);

        const rating = Number(data.rating);
        const story = String(data.story || '').trim();
        if (!Number.isInteger(rating) || rating < 1 || rating > 5
            || story.length < 15 || story.length > 1200) {
            return sendJson(response, 400, {
                error: 'Choose a 1–5 star rating and write a story of 15–1,200 characters.',
            });
        }

        const approvedApplication = await get(`
            SELECT 1 FROM applications
            WHERE user_id = ? AND status = 'Disetujui'
        `, [auth.id]);
        if (!approvedApplication) {
            return sendJson(response, 403, {
                error: 'Reviews are available after an adoption application is approved.',
            });
        }

        await run(`
            INSERT INTO reviews (user_id, rating, story)
            VALUES (?, ?, ?)
        `, [auth.id, rating, story]);

        return sendJson(response, 201, { ok: true });
    }

    // Rute yang hanya boleh dipakai admin.
    if (request.method === 'GET' && route === '/api/admin/summary') {
        return adminSummary(response);
    }
    if (request.method === 'POST' && route === '/api/admin/pets') {
        return addPet(data, response);
    }
    const petRoute = route.match(/^\/api\/admin\/pets\/(\d+)$/);
    if (request.method === 'PATCH' && petRoute) {
        return updatePet(Number(petRoute[1]), data, response);
    }
    if (request.method === 'DELETE' && petRoute) {
        return deletePet(Number(petRoute[1]), response);
    }
    if (request.method === 'PATCH' && /^\/api\/admin\/applications\/\d+$/.test(route)) {
        return decideApplication(route, data, response);
    }

    return sendJson(response, 404, { error: 'API endpoint not found.' });
}

// Mengirim halaman HTML dan aset publik dari folder public.
async function handleStatic(request, response, route) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405);
        return response.end();
    }

    const requestedFile = route === '/' ? '/index.html' : route;
    let candidate;
    try {
        candidate = path.resolve(publicDir, `.${decodeURIComponent(requestedFile)}`);
    } catch {
        response.writeHead(400);
        return response.end('Invalid page address.');
    }

    if (!candidate.startsWith(publicDir + path.sep)) {
        response.writeHead(403);
        return response.end('Forbidden');
    }
    if (!existsSync(candidate)) {
        response.writeHead(404);
        return response.end('Page not found.');
    }

    try {
        const content = await readFile(candidate);
        response.writeHead(200, {
            'Content-Type': mimeTypes[path.extname(candidate)] || 'application/octet-stream',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin',
            'X-Frame-Options': 'DENY',
            'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
        });
        return response.end(request.method === 'HEAD' ? undefined : content);
    } catch {
        response.writeHead(404);
        return response.end();
    }
}

// Titik masuk setiap permintaan web; mengubah error server menjadi jawaban JSON.
async function handleRequest(request, response) {
    const url = new URL(request.url, 'http://localhost');

    try {
        if (url.pathname.startsWith('/api/')) {
            return await handleApi(request, response, url);
        }
        return await handleStatic(request, response, url.pathname);
    } catch (error) {
        const status = error.status || 500;
        const message = error.status ? error.message : 'A server error occurred.';
        return sendJson(response, status, { error: message });
    }
}

// Menyalakan web hanya pada komputer ini, menggunakan PORT dari .env atau port 3000.
const server = http.createServer(handleRequest);
const port = Number(process.env.PORT) || 3000;

server.listen(port, '127.0.0.1', () => {
    console.log(`TemanPaw is running at http://127.0.0.1:${port}`);
});

// Menutup server dan pool MySQL dengan rapi saat pengguna menekan Ctrl+C.
process.on('SIGINT', () => {
    server.close(async () => {
        await pool.end();
        process.exit(0);
    });
});
