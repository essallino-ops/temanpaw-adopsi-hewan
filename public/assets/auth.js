// Logika bersama untuk formulir daftar akun dan login.
import { api, init } from './app.js';

await init();

const form = document.querySelector('#loginForm')
    || document.querySelector('#registerForm');

if (form && window.temanpawUser) {
    location.href = window.temanpawUser.role === 'admin'
        ? '/admin.html'
        : '/account.html';
}

// Kirim data ke endpoint yang sesuai lalu arahkan pengguna berdasarkan perannya.
form?.addEventListener('submit', async event => {
    event.preventDefault();

    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;

    const values = Object.fromEntries(new FormData(form));
    const endpoint = form.id === 'loginForm' ? '/api/login' : '/api/register';

    try {
        const result = await api(endpoint, {
            method: 'POST',
            body: JSON.stringify(values),
        });

        window.temanpawUser = { ...result.user, csrf: result.csrf };
        location.href = result.user.role === 'admin'
            ? '/admin.html'
            : '/account.html';
    } catch (error) {
        const message = document.querySelector('#message');
        message.className = 'notice';
        message.textContent = error.message;
        submitButton.disabled = false;
    }
});
