// Lapisan database: membaca konfigurasi lokal, membuat koneksi MySQL, dan menyediakan helper query.
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

async function loadLocalEnvironment() {
    // Memuat pengaturan dari .env tanpa menimpa variabel lingkungan yang sudah diberikan sistem.
    try {
        const contents = await readFile(path.join(root, '.env'), 'utf8');
        for (const line of contents.split(/\r?\n/)) {
            const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
            if (!match || Object.hasOwn(process.env, match[1])) continue;
            const value = match[2].replace(/^(['"])(.*)\1$/, '$2');
            process.env[match[1]] = value;
        }
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
}

await loadLocalEnvironment();

const databaseName = process.env.MYSQL_DATABASE || 'temanpaw';
const databaseHost = process.env.MYSQL_HOST || '127.0.0.1';
if (!/^[A-Za-z0-9_]+$/.test(databaseName)) {
    throw new Error('MYSQL_DATABASE may contain only letters, numbers, and underscores.');
}

export const pool = mysql.createPool({
    host: databaseHost,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'temanpaw_app',
    password: process.env.MYSQL_PASSWORD || '',
    database: databaseName,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4',
    timezone: 'Z',
    // Permit MySQL's default RSA key exchange only over this machine's loopback.
    allowPublicKeyRetrieval: ['127.0.0.1', 'localhost', '::1'].includes(databaseHost),
});

// Membuat tabel aplikasi saat server mulai; CREATE IF NOT EXISTS menjaga data lama tetap ada.
export async function initializeDatabase() {
    const schema = `
        CREATE TABLE IF NOT EXISTS users (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(80) NOT NULL,
            email VARCHAR(254) NOT NULL UNIQUE,
            password_hash VARCHAR(180) NOT NULL,
            role VARCHAR(16) NOT NULL DEFAULT 'user',
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT chk_users_role CHECK (role IN ('user', 'admin'))
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

        CREATE TABLE IF NOT EXISTS pets (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(80) NOT NULL,
            type VARCHAR(40) NOT NULL,
            breed VARCHAR(80) NOT NULL,
            age VARCHAR(40) NOT NULL,
            sex VARCHAR(16) NOT NULL,
            location VARCHAR(80) NOT NULL,
            emoji VARCHAR(32) NOT NULL DEFAULT '🐾',
            color CHAR(7) NOT NULL DEFAULT '#e9f2eb',
            description TEXT NOT NULL,
            photo_path VARCHAR(255) NULL,
            status VARCHAR(32) NOT NULL DEFAULT 'Tersedia',
            archived_at DATETIME NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_pets_catalog (archived_at, status, created_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

        CREATE TABLE IF NOT EXISTS applications (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            user_id BIGINT UNSIGNED NOT NULL,
            pet_id BIGINT UNSIGNED NOT NULL,
            message TEXT NOT NULL,
            alone_time VARCHAR(40) NOT NULL DEFAULT '',
            other_pets VARCHAR(800) NOT NULL DEFAULT '',
            home_setup VARCHAR(800) NOT NULL DEFAULT '',
            vet_plan VARCHAR(800) NOT NULL DEFAULT '',
            household_agreed TINYINT(1) NOT NULL DEFAULT 0,
            review_note VARCHAR(1000) NOT NULL DEFAULT '',
            adopter_response VARCHAR(1200) NOT NULL DEFAULT '',
            status VARCHAR(32) NOT NULL DEFAULT 'Menunggu',
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uq_application_adopter_pet (user_id, pet_id),
            INDEX idx_applications_status (status, id),
            CONSTRAINT fk_applications_user FOREIGN KEY (user_id) REFERENCES users(id),
            CONSTRAINT fk_applications_pet FOREIGN KEY (pet_id) REFERENCES pets(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

        CREATE TABLE IF NOT EXISTS reviews (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            user_id BIGINT UNSIGNED NOT NULL,
            rating TINYINT UNSIGNED NOT NULL,
            story TEXT NOT NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_reviews_created (id),
            CONSTRAINT fk_reviews_user FOREIGN KEY (user_id) REFERENCES users(id),
            CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

        CREATE TABLE IF NOT EXISTS sessions (
            token_hash CHAR(64) NOT NULL PRIMARY KEY,
            user_id BIGINT UNSIGNED NOT NULL,
            csrf VARCHAR(64) NOT NULL,
            expires_at BIGINT NOT NULL,
            INDEX idx_sessions_user (user_id),
            INDEX idx_sessions_expiry (expires_at),
            CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
    `;

    for (const statement of schema.split(';').map(value => value.trim()).filter(Boolean)) {
        await pool.query(statement);
    }
}

// Mengambil satu baris hasil query, misalnya satu akun atau satu hewan.
export async function get(sql, values = []) {
    const [rows] = await pool.execute(sql, values);
    return rows[0];
}

// Mengambil semua baris hasil query, misalnya daftar hewan atau pengajuan.
export async function all(sql, values = []) {
    const [rows] = await pool.execute(sql, values);
    return rows;
}

// Menjalankan INSERT, UPDATE, atau DELETE dan mengembalikan ringkasan hasilnya.
export async function run(sql, values = []) {
    const [result] = await pool.execute(sql, values);
    return result;
}

