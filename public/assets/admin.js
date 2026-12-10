// Logika dashboard admin untuk meninjau pengajuan dan mengelola katalog hewan.
import { api, init, escapeHtml, petTypeLabel, initPetDetails, toast } from './app.js';

await init();

let currentPets = [];
let selectedPhotoData = null;
let editingPet = null;
const petDialog = document.querySelector('#petDialog');
const petForm = document.querySelector('#petForm');
const followupDialog = document.querySelector('#followupDialog');
const followupForm = document.querySelector('#followupForm');
const showPetDetails = initPetDetails();

if (!window.temanpawUser) {
    location.href = '/login.html';
} else if (window.temanpawUser.role !== 'admin') {
    location.href = '/account.html';
} else {
    await loadDashboard();
}

// Memuat statistik, pengajuan, dan data hewan dari API admin.
async function loadDashboard() {
    try {
        const { stats, applications, pets } = await api('/api/admin/summary');
        currentPets = pets;

        document.querySelector('#availableCount').textContent = stats.available;
        document.querySelector('#pendingCount').textContent = stats.pending;
        document.querySelector('#adoptedCount').textContent = stats.adopted;
        document.querySelector('#declinedCount').textContent = stats.declined;

        renderApplications(applications);
        renderPets();
        renderAdoptedPets();
    } catch (error) {
        toast(error.message);
        const message = escapeHtml(error.message);
        document.querySelector('#pendingApplications').innerHTML = `
            <div class="admin-empty">
                Could not load applications: ${message}
                <button class="admin-action-button" id="retryDashboard">Retry</button>
            </div>`;
        document.querySelector('#approvedApplications').innerHTML = '';
        document.querySelector('#followupApplications').innerHTML = '';
        document.querySelector('#declinedApplications').innerHTML = '';
        document.querySelector('#petTable').innerHTML = `
            <div class="admin-empty">Catalog data could not be loaded.</div>`;
        document.querySelector('#adoptedPetTable').innerHTML = `
            <div class="admin-empty">Approved pet data could not be loaded.</div>`;
        document.querySelector('#retryDashboard')
            .addEventListener('click', loadDashboard);
    }
}

// Memisahkan pengajuan menjadi antrean: pending, tindak lanjut, approved, declined.
function renderApplications(applications) {
    renderApplicationGroup(
        'pendingApplications',
        applications.filter(application => application.status === 'Menunggu'),
        'No pending applications.',
    );
    renderApplicationGroup(
        'followupApplications',
        applications.filter(application => application.status === 'Perlu informasi'),
        'No applications are waiting for an adopter reply.',
    );
    renderApplicationGroup(
        'approvedApplications',
        applications.filter(application => application.status === 'Disetujui'),
        'No approved adoptions yet.',
    );
    renderApplicationGroup(
        'declinedApplications',
        applications.filter(application => application.status === 'Ditolak'),
        'No declined applications.',
    );
}

// Menggambar tabel satu kelompok pengajuan beserta tombol keputusan admin.
function renderApplicationGroup(containerId, applications, emptyMessage) {
    const container = document.querySelector(`#${containerId}`);
    if (!applications.length) {
        container.innerHTML = `<div class="admin-empty">${emptyMessage}</div>`;
        return;
    }

    const rows = applications.map(application => `
        <tr>
            <td class="admin-applicant">
                ${escapeHtml(application.user_name)}<br>
                <small>${escapeHtml(application.email)}</small>
            </td>
            <td>${escapeHtml(application.pet_name)} · ${escapeHtml(petTypeLabel(application.type))}</td>
            <td>${renderCarePlan(application)}</td>
            <td>${escapeHtml(application.created_at)}</td>
            <td>
                <span class="pill status-${application.status === 'Perlu informasi' ? 'needs-info' : application.status.toLowerCase()}">
                    ${application.status === 'Menunggu' ? 'Pending review' : application.status === 'Disetujui' ? 'Approved' : application.status === 'Ditolak' ? 'Declined' : 'Waiting for adopter'}
                </span>
            </td>
            <td>${renderDecisionButtons(application)}</td>
        </tr>
    `).join('');

    container.innerHTML = `
        <table class="table admin-table">
            <thead>
                <tr>
                    <th>APPLICANT</th>
                    <th>PET</th>
                    <th>CARE PLAN &amp; REVIEW</th>
                    <th>SUBMITTED</th>
                    <th>STATUS</th>
                    <th>ACTIONS</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>`;

    container.querySelectorAll('[data-decision]').forEach(button => {
        button.addEventListener('click', () => decideApplication(button));
    });
}

// Menyusun jawaban rencana perawatan agar admin mudah menilai kesiapan adopter.
function renderCarePlan(application) {
    const entries = [
        ['Why this pet?', application.message],
        ['Time alone', application.alone_time],
        ['Other pets', application.other_pets],
        ['Home setup', application.home_setup],
        ['Vet plan', application.vet_plan],
        ['Household agrees', application.household_agreed ? 'Yes' : 'No'],
        ['Admin question', application.review_note],
        ['Adopter reply', application.adopter_response],
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');
    return `<details class="application-details">
        <summary>View answers (${entries.length})</summary>
        <dl>${entries.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join('')}</dl>
    </details>`;
}

// Menampilkan pilihan setujui, tolak, atau minta informasi tambahan.
function renderDecisionButtons(application) {
    if (application.status !== 'Menunggu') return '—';

    return `<div class="admin-actions">
        <button class="admin-action-button" data-decision="Disetujui"
            data-id="${application.id}">Approve</button>
        <button class="admin-action-button delete" data-decision="Ditolak"
            data-id="${application.id}">Decline</button>
        <button class="admin-action-button" data-decision="Perlu informasi"
            data-id="${application.id}">Request info</button>
    </div>`;
}

// Menyaring katalog yang masih aktif berdasarkan teks pencarian admin.
function renderPets() {
    const searchTerm = document.querySelector('#petSearch').value.trim().toLowerCase();
    const allCatalogPets = currentPets.filter(pet => pet.status !== 'Diadopsi');
    const pets = allCatalogPets.filter(pet => matchesPetSearch(pet, searchTerm));
    const emptyMessage = allCatalogPets.length
        ? 'No pets match your search.'
        : 'Your catalog is empty. Add your first pet.';
    renderPetTable(pets, 'petTable', emptyMessage);
}

// Menampilkan dan mencari hewan yang pengajuannya sudah disetujui.
function renderAdoptedPets() {
    const searchTerm = document.querySelector('#adoptedPetSearch').value.trim().toLowerCase();
    const allAdoptedPets = currentPets.filter(pet => pet.status === 'Diadopsi');
    const pets = allAdoptedPets.filter(pet => matchesPetSearch(pet, searchTerm));
    const emptyMessage = allAdoptedPets.length
        ? 'No approved pets match your search.'
        : 'No pets have an approved adoption yet.';
    renderPetTable(pets, 'adoptedPetTable', emptyMessage);
}

function matchesPetSearch(pet, searchTerm) {
    const searchable = `${pet.name} ${pet.type} ${pet.breed} ${pet.location}`;
    return searchable.toLowerCase().includes(searchTerm);
}

// Membentuk tabel hewan dengan tombol lihat detail, edit, dan hapus.
function renderPetTable(pets, containerId, emptyMessage) {
    const container = document.querySelector(`#${containerId}`);
    if (!pets.length) {
        container.innerHTML = `<div class="admin-empty">${emptyMessage}</div>`;
        return;
    }

    const rows = pets.map(pet => `
        <tr>
            <td>
                <div class="admin-pet-name">
                    <button class="admin-pet-preview" type="button" data-view-pet="${pet.id}"
                        aria-label="View details for ${escapeHtml(pet.name)}">
                        ${pet.photo_path
                            ? `<img class="admin-pet-emoji admin-pet-photo" src="${escapeHtml(pet.photo_path)}" alt="">`
                            : `<span class="admin-pet-emoji">${escapeHtml(pet.emoji)}</span>`}
                    </button>
                <span>${escapeHtml(pet.name)}</span>
                </div>
            </td>
            <td class="admin-pet-type">
                ${escapeHtml(petTypeLabel(pet.type))}<br>
                <small>${escapeHtml(pet.breed)} · ${escapeHtml(pet.age)}</small>
            </td>
            <td>${escapeHtml(pet.location)}</td>
            <td><span class="pill">${pet.status === 'Tersedia' ? 'Available' : pet.status === 'Dalam proses' ? 'In progress' : 'Adopted'}</span></td>
            <td>
                <div class="admin-actions">
                    <button class="admin-action-button" data-edit-pet="${pet.id}">
                        Edit
                    </button>
                    <button class="admin-action-button delete" data-delete-pet="${pet.id}">
                        Delete
                    </button>
                </div>
            </td>
        </tr>
    `).join('');

    container.innerHTML = `
        <table class="table admin-table">
            <thead>
                <tr>
                    <th>PET</th>
                    <th>ANIMAL &amp; AGE</th>
                    <th>LOCATION</th>
                    <th>STATUS</th>
                    <th>ACTIONS</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>`;

    container.querySelectorAll('[data-edit-pet]').forEach(button => {
        button.addEventListener('click', () => editPet(Number(button.dataset.editPet)));
    });
    container.querySelectorAll('[data-view-pet]').forEach(button => {
        button.addEventListener('click', () => {
            const pet = pets.find(item => item.id === Number(button.dataset.viewPet));
            if (pet) showPetDetails(pet);
        });
    });
    container.querySelectorAll('[data-delete-pet]').forEach(button => {
        button.addEventListener('click', () => removePet(Number(button.dataset.deletePet)));
    });
}

// Mengirim keputusan admin; permintaan informasi membuka dialog untuk menulis catatan.
async function decideApplication(button) {
    const status = button.dataset.decision;

    if (status === 'Perlu informasi') {
        followupForm.reset();
        followupForm.elements.applicationId.value = button.dataset.id;
        document.querySelector('#followupMessage').textContent = '';
        followupDialog.showModal();
        return;
    }

    try {
        await api(`/api/admin/applications/${button.dataset.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status }),
        });
        toast(`Application ${status === 'Disetujui' ? 'approved' : 'declined'}.`);
        await loadDashboard();
    } catch (error) {
        toast(error.message);
    }
}

// Menyimpan pertanyaan admin dan mengirim permintaan tindak lanjut ke adopter.
followupForm.addEventListener('submit', async event => {
    event.preventDefault();
    const submitButton = document.querySelector('#sendFollowup');
    submitButton.disabled = true;
    document.querySelector('#followupMessage').textContent = '';
    try {
        await api(`/api/admin/applications/${followupForm.elements.applicationId.value}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'Perlu informasi', reviewNote: followupForm.elements.reviewNote.value }),
        });
        followupDialog.close();
        toast('Follow-up question sent to the adopter.');
        await loadDashboard();
    } catch (error) {
        document.querySelector('#followupMessage').textContent = error.message;
    } finally {
        submitButton.disabled = false;
    }
});

document.querySelector('#cancelFollowup').addEventListener('click', () => followupDialog.close());
document.querySelector('#closeFollowupDialog').addEventListener('click', () => followupDialog.close());

// Membuka formulir tambah/edit dengan data hewan yang dipilih.
function openPetDialog(pet = null) {
    petForm.reset();
    editingPet = pet;
    selectedPhotoData = null;
    petForm.elements.id.value = pet?.id || '';
    petForm.elements.name.value = pet?.name || '';
    petForm.elements.type.value = pet?.type || 'Kucing';
    petForm.elements.breed.value = pet?.breed || '';
    petForm.elements.age.value = pet?.age || '';
    petForm.elements.sex.value = pet?.sex || 'Betina';
    petForm.elements.location.value = pet?.location || 'Jakarta';
    petForm.elements.emoji.value = pet?.emoji || '🐾';
    petForm.elements.description.value = pet?.description || '';
    petForm.elements.photo.value = '';
    petForm.elements.removePhoto.checked = false;
    document.querySelector('#removePhotoWrap').hidden = !pet?.photo_path;
    updatePhotoPreview(pet?.photo_path || null);

    document.querySelector('#petDialogTitle').textContent = pet
        ? `Edit ${pet.name}`
        : 'Add a pet';
    document.querySelector('#savePetButton').textContent = pet
        ? 'Save changes'
        : 'Save pet';
    document.querySelector('#petFormMessage').textContent = '';
    petDialog.showModal();
}

// Memperbarui pratinjau foto sebelum hewan disimpan.
function updatePhotoPreview(source) {
    const image = document.querySelector('#photoPreviewImage');
    const fallback = document.querySelector('#photoFallback');

    image.hidden = !source;
    image.removeAttribute('src');
    fallback.hidden = Boolean(source);
    if (source) image.src = source;
}

// Mencari data hewan dan membuka dialog edit.
function editPet(petId) {
    const pet = currentPets.find(item => item.id === petId);
    if (pet) openPetDialog(pet);
}

// Meminta konfirmasi admin lalu menghapus atau mengarsipkan hewan melalui API.
async function removePet(petId) {
    const pet = currentPets.find(item => item.id === petId);
    if (!pet) return;

    const confirmed = window.confirm(
        `Remove ${pet.name} from the catalog? Any adoption history will be kept.`,
    );
    if (!confirmed) return;

    try {
        const result = await api(`/api/admin/pets/${pet.id}`, { method: 'DELETE' });
        toast(result.archived
            ? `${pet.name} was removed. Adoption history was preserved.`
            : `${pet.name} was deleted.`);
        await loadDashboard();
    } catch (error) {
        toast(error.message);
    }
}

// Mengirim data formulir hewan baru/perubahan termasuk foto yang dipilih.
petForm.addEventListener('submit', async event => {
    event.preventDefault();

    const values = Object.fromEntries(new FormData(petForm));
    const petId = values.id;
    delete values.id;
    delete values.photo;
    delete values.removePhoto;
    values.color = values.type === 'Kucing'
        ? '#eee0e8'
        : values.type === 'Anjing' ? '#e5e8d9' : '#e9f2eb';
    values.photoData = selectedPhotoData;
    values.removePhoto = petForm.elements.removePhoto.checked;

    const endpoint = petId
        ? `/api/admin/pets/${petId}`
        : '/api/admin/pets';
    const method = petId ? 'PATCH' : 'POST';
    const saveButton = document.querySelector('#savePetButton');

    saveButton.disabled = true;
    document.querySelector('#petFormMessage').textContent = '';

    try {
        await api(endpoint, {
            method,
            body: JSON.stringify(values),
        });
        petDialog.close();
        selectedPhotoData = null;
        editingPet = null;
        toast(petId ? 'Pet details saved.' : 'Pet added to the catalog.');
        await loadDashboard();
    } catch (error) {
        document.querySelector('#petFormMessage').textContent = error.message;
    } finally {
        saveButton.disabled = false;
    }
});

// Membaca foto pilihan admin dan memeriksa batas ukuran sebelum ditampilkan.
document.querySelector('#photoInput').addEventListener('change', event => {
    const file = event.currentTarget.files?.[0];
    if (!file) return;

    const message = document.querySelector('#petFormMessage');
    if (file.size > 5 * 1024 * 1024) {
        event.currentTarget.value = '';
        selectedPhotoData = null;
        document.querySelector('#savePetButton').disabled = false;
        updatePhotoPreview(editingPet?.photo_path || null);
        message.textContent = 'Photos must be 5 MB or smaller.';
        return;
    }

    const reader = new FileReader();
    document.querySelector('#savePetButton').disabled = true;
    message.textContent = 'Preparing photo…';
    reader.addEventListener('load', () => {
        selectedPhotoData = reader.result;
        petForm.elements.removePhoto.checked = false;
        updatePhotoPreview(selectedPhotoData);
        message.textContent = '';
        document.querySelector('#savePetButton').disabled = false;
    });
    reader.addEventListener('error', () => {
        selectedPhotoData = null;
        updatePhotoPreview(editingPet?.photo_path || null);
        message.textContent = 'This photo could not be read. Try another file.';
        document.querySelector('#savePetButton').disabled = false;
    });
    reader.readAsDataURL(file);
});

petForm.elements.removePhoto.addEventListener('change', event => {
    if (event.currentTarget.checked) {
        selectedPhotoData = null;
        petForm.elements.photo.value = '';
        updatePhotoPreview(null);
        return;
    }

    updatePhotoPreview(editingPet?.photo_path || selectedPhotoData);
});

document.querySelector('#addPetButton').addEventListener('click', () => openPetDialog());
document.querySelector('#cancelPetDialog').addEventListener('click', () => petDialog.close());
document.querySelector('#closePetDialog').addEventListener('click', () => petDialog.close());
document.querySelector('#petSearch').addEventListener('input', renderPets);
document.querySelector('#adoptedPetSearch').addEventListener('input', renderAdoptedPets);
