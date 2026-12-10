// Logika profil adopter: ringkasan akun, status pengajuan, balasan, dan ulasan.
import { api, init, escapeHtml, petTypeLabel, toast } from './app.js';

await init();

if (!window.temanpawUser) {
    location.href = '/login.html';
} else if (window.temanpawUser.role === 'admin') {
    location.href = '/admin.html';
} else {
    showProfile(window.temanpawUser);
    await loadApplications();
}

// Mengisi sapaan, email, dan inisial pengguna pada halaman profil.
function showProfile(user) {
    const name = user.name.trim();
    const initials = name
        .split(/\s+/)
        .slice(0, 2)
        .map(part => part[0])
        .join('')
        .toUpperCase();

    document.querySelector('#welcome').textContent = `Hello, ${name}`;
    document.querySelector('#profileEmail').textContent = user.email;
    document.querySelector('#profileInitials').textContent = initials;
}

// Memuat semua pengajuan milik pengguna dan menghitung ringkasan statusnya.
async function loadApplications() {
    const { applications } = await api('/api/my/applications');
    const pendingCount = applications.filter(item => ['Menunggu', 'Perlu informasi'].includes(item.status)).length;
    const approvedCount = applications.filter(item => item.status === 'Disetujui').length;

    document.querySelector('#totalApplications').textContent = applications.length;
    document.querySelector('#pendingApplications').textContent = pendingCount;
    document.querySelector('#approvedApplications').textContent = approvedCount;

    renderApplications(applications);
    updateReviewAccess(approvedCount > 0);
}

// Menampilkan daftar pengajuan atau petunjuk jika pengguna belum mengirim pengajuan.
function renderApplications(applications) {
    const container = document.querySelector('#applications');

    if (!applications.length) {
        container.innerHTML = `
            <div class="profile-empty">
                <span class="profile-empty-icon">🐾</span>
                <h3>Your adoption journey starts here</h3>
                <p>Find the right companion and send an application to get started.</p>
                <a class="button" href="/search.html">Browse pets</a>
            </div>`;
        return;
    }

    container.innerHTML = applications.map(renderApplication).join('');
    container.querySelectorAll('[data-adopter-response]').forEach(form => {
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const response = form.elements.adopterResponse.value;
            const button = form.querySelector('button[type="submit"]');
            button.disabled = true;
            try {
                await api(`/api/my/applications/${form.dataset.adopterResponse}/respond`, {
                    method: 'POST', body: JSON.stringify({ adopterResponse: response }),
                });
                toast('Your reply was sent. The application is back under review.');
                await loadApplications();
            } catch (error) {
                toast(error.message);
                button.disabled = false;
            }
        });
    });
}

// Membentuk kartu pengajuan beserta status, catatan admin, dan kotak balasan.
function renderApplication(application) {
    const statusClass = application.status === 'Perlu informasi'
        ? 'needs-info'
        : application.status.toLowerCase();
    const approved = application.status === 'Disetujui';
    const pending = application.status === 'Menunggu';
    const needsInfo = application.status === 'Perlu informasi';
    const progressClass = approved ? 'complete' : pending || needsInfo ? 'current' : 'stopped';
    const progressLabel = approved
        ? 'Application approved'
        : needsInfo
            ? 'Your reply is needed'
            : pending
            ? 'Waiting for review'
            : 'Application declined';
    const statusLabel = {
        Menunggu: 'Pending review',
        Disetujui: 'Approved',
        Ditolak: 'Declined',
        'Perlu informasi': 'Needs your reply',
    }[application.status] || application.status;

    return `
        <article class="application-card">
            <div class="application-card-top">
                <div class="application-pet">
                    <span class="application-pet-icon">${escapeHtml(application.emoji)}</span>
                    <div>
                        <h3>${escapeHtml(application.pet_name)}</h3>
                        <p>${petTypeLabel(application.type)} · Submitted ${escapeHtml(application.created_at)}</p>
                    </div>
                </div>
                <span class="application-status status-${statusClass}">
                    ${escapeHtml(statusLabel)}
                </span>
            </div>
            <div class="application-progress ${progressClass}">
                <span class="progress-dot">${approved ? '✓' : pending ? '2' : '!'}</span>
                <div>
                    <strong>${escapeHtml(progressLabel)}</strong>
                    <p>${getStatusDescription(application.status)}</p>
                </div>
            </div>
            ${application.review_note ? `<div class="application-review-note"><strong>Message from the adoption team</strong><p>${escapeHtml(application.review_note)}</p></div>` : ''}
            ${needsInfo ? `<form class="adopter-response-form" data-adopter-response="${application.id}">
                <label class="field"><span>Your reply</span><textarea name="adopterResponse" required minlength="5" maxlength="1200" placeholder="Answer the team’s question with helpful details.">${escapeHtml(application.adopter_response || '')}</textarea></label>
                <button class="button" type="submit">Send reply</button>
            </form>` : application.adopter_response ? `<div class="application-review-note"><strong>Your reply</strong><p>${escapeHtml(application.adopter_response)}</p></div>` : ''}
            ${application.status === 'Ditolak'
                ? '<a class="muted-link" href="/search.html">Lihat teman lain →</a>'
                : ''}
        </article>`;
}

// Memberi penjelasan singkat berdasarkan status pengajuan.
function getStatusDescription(status) {
    if (status === 'Disetujui') {
        return 'Your application has been approved. Contact the shelter to arrange the next steps.';
    }
    if (status === 'Ditolak') {
        return 'You can browse other pets and submit another application.';
    }
    if (status === 'Perlu informasi') {
        return 'The adoption team has a question. Reply below so they can continue reviewing your application.';
    }
    return 'The team is reviewing your application. Updates will appear here.';
}

// Ulasan hanya dapat dikirim setelah setidaknya satu adopsi disetujui.
function updateReviewAccess(hasApprovedApplication) {
    const form = document.querySelector('#reviewForm');
    const message = document.querySelector('#reviewMessage');

    form.hidden = !hasApprovedApplication;
    message.textContent = hasApprovedApplication
        ? 'Your story can help another family prepare to adopt.'
        : 'The review form will be available after an application is approved.';
}

// Mengirim cerita dan rating adopter yang sudah memenuhi syarat.
document.querySelector('#reviewForm').addEventListener('submit', async event => {
    event.preventDefault();

    const form = event.currentTarget;
    const review = Object.fromEntries(new FormData(form));

    try {
        await api('/api/reviews', {
            method: 'POST',
            body: JSON.stringify(review),
        });
        form.reset();
        toast('Thanks for sharing your story!');
    } catch (error) {
        toast(error.message);
    }
});
