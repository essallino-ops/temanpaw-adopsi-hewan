// Fungsi bersama untuk semua halaman: komunikasi API, tampilan, dan pengamanan teks.
// Mengirim permintaan ke server dan otomatis menyertakan token CSRF saat pengguna login.
export async function api(url, options = {}) {
    const headers = {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
    };

    const user = window.temanpawUser;
    if (user?.csrf) {
        headers['X-CSRF-Token'] = user.csrf;
    }

    const response = await fetch(url, {
        ...options,
        headers,
        credentials: 'same-origin',
    });

    const result = await response
        .json()
        .catch(() => ({ error: 'Respons server tidak bisa dibaca.' }));

    if (!response.ok) {
        throw new Error(result.error || 'The request could not be completed.');
    }

    return result;
}

// Menampilkan notifikasi singkat di bagian bawah halaman.
export function toast(message) {
    const element = document.querySelector('#toast');
    if (!element) return;

    element.textContent = message;
    element.classList.add('on');
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => element.classList.remove('on'), 2800);
}

// Mengubah karakter khusus menjadi teks aman sebelum data dimasukkan ke HTML.
export function escapeHtml(value = '') {
    const replacements = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    };

    return String(value).replace(/[&<>"']/g, character => replacements[character]);
}

// Menerjemahkan jenis hewan dari nilai database ke label bahasa Inggris di web.
export function petTypeLabel(type) {
    const labels = {
        Kucing: 'Cat',
        Anjing: 'Dog',
        Kelinci: 'Rabbit',
        Burung: 'Bird',
        Hamster: 'Hamster',
        Marmut: 'Guinea pig',
        'Kura-kura': 'Turtle',
        Lainnya: 'Other',
    };

    return labels[type] || type || 'Other';
}

// Memilih kelas tampilan gambar sesuai jenis hewan.
export function petArtClass(type) {
    if (type === 'Kucing') return 'cat';
    if (type === 'Anjing') return 'dog';
    return 'other';
}

// Menampilkan foto hewan jika tersedia; jika tidak, gunakan emoji sebagai pengganti.
export function petImage(pet) {
    if (pet.photo_path) {
        return `<img class="pet-photo" src="${escapeHtml(pet.photo_path)}" alt="Photo of ${escapeHtml(pet.name)}">`;
    }

    return `<span class="animal">${escapeHtml(pet.emoji)}</span>`;
}

// Mengisi dan membuka dialog detail hewan, dengan tombol apply opsional.
export function initPetDetails(onApply = null) {
    const dialog = document.querySelector('#petDetailsDialog');
    if (!dialog) return () => {};

    const image = dialog.querySelector('#petDetailsImage');
    const emoji = dialog.querySelector('#petDetailsEmoji');
    const applyButton = dialog.querySelector('#petDetailsApply');
    const closeButton = dialog.querySelector('#closePetDetails');

    closeButton.addEventListener('click', () => dialog.close());
    applyButton.hidden = typeof onApply !== 'function';
    if (onApply) {
        applyButton.addEventListener('click', () => {
            const petId = Number(dialog.dataset.petId);
            dialog.close();
            onApply(petId);
        });
    }

    return pet => {
        dialog.dataset.petId = String(pet.id);
        dialog.querySelector('#petDetailsType').textContent = petTypeLabel(pet.type);
        dialog.querySelector('#petDetailsName').textContent = pet.name;
        dialog.querySelector('#petDetailsFacts').textContent =
            `${pet.breed} · ${pet.age} · ${pet.sex === 'Jantan' ? 'Male' : 'Female'}`;
        dialog.querySelector('#petDetailsLocation').textContent = pet.location;
        dialog.querySelector('#petDetailsDescription').textContent = pet.description;

        if (pet.photo_path) {
            image.src = pet.photo_path;
            image.alt = `Photo of ${pet.name}`;
            image.hidden = false;
            emoji.hidden = true;
        } else {
            image.removeAttribute('src');
            image.hidden = true;
            emoji.textContent = pet.emoji || '🐾';
            emoji.hidden = false;
        }

        dialog.showModal();
    };
}

// Memeriksa sesi pengguna dan menyiapkan navigasi login/profil di header.
export async function init() {
    const result = await api('/api/me');
    window.temanpawUser = result.user
        ? { ...result.user, csrf: result.csrf }
        : null;

    const authArea = document.querySelector('#authArea');
    if (authArea) {
        const user = result.user;
        authArea.innerHTML = user
            ? `<span class="avatar" title="${escapeHtml(user.name)}">${escapeHtml(user.name.slice(0, 1).toUpperCase())}</span>
                <a class="button secondary" href="${user.role === 'admin' ? '/admin.html' : '/account.html'}">
                    ${user.role === 'admin' ? 'Admin dashboard' : 'My profile'}
                </a>`
            : `<a class="login-link" href="/login.html">Sign in</a>
                <a class="button" href="/register.html">Sign up</a>`;
    }

    document.querySelectorAll('[data-logout]').forEach(button => {
        button.addEventListener('click', async () => {
            try {
                await api('/api/logout', {
                    method: 'POST',
                    body: '{}',
                });
                location.href = '/';
            } catch (error) {
                toast(error.message);
            }
        });
    });
}

// Menandai tautan navigasi yang sesuai dengan halaman yang sedang dibuka.
export function setActiveNav() {
    const currentPath = location.pathname;
    document.querySelectorAll('.nav a').forEach(link => {
        if (link.getAttribute('href') === currentPath) {
            link.classList.add('active');
        }
    });
}
