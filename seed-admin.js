// Skrip terminal untuk membuat atau memperbarui akun admin di database MySQL.
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { randomBytes, scryptSync } from 'node:crypto';
import { initializeDatabase, pool, run } from './database.js';

const prompt = createInterface({ input, output });

try {
    // Pastikan tabel MySQL sudah tersedia sebelum membuat akun.
    await initializeDatabase();
    const name = (await prompt.question('Admin name: ')).trim();
    const email = (await prompt.question('Admin email: ')).trim().toLowerCase();
    const password = await prompt.question('Admin password (at least 12 characters): ');

    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (name.length < 2 || name.length > 80 || !validEmail || password.length < 12) {
        throw new Error('Please check the name, email, and password requirements.');
    }

    // Simpan kata sandi sebagai hash scrypt dengan salt acak, bukan sebagai teks biasa.
    const salt = randomBytes(16).toString('hex');
    const passwordHash = scryptSync(password, salt, 64).toString('hex');
    // Jika email sudah terdaftar, ubah akun tersebut menjadi admin dan perbarui kata sandinya.
    await run(`
        INSERT INTO users (name, email, password_hash, role)
        VALUES (?, ?, ?, 'admin')
        ON DUPLICATE KEY UPDATE
            name = VALUES(name), password_hash = VALUES(password_hash), role = 'admin'
    `, [name, email, `${salt}:${passwordHash}`]);

    console.log(`Admin account ${email} is ready.`);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    prompt.close();
    await pool.end();
}
