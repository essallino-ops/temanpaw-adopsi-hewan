// Logika halaman pencarian: filter katalog dan kirim formulir pengajuan adopsi.
import { api, init, escapeHtml, petImage, petTypeLabel, petArtClass, initPetDetails, toast } from './app.js';

await init();

const grid = document.querySelector('#petGrid');
const query = document.querySelector('#query');
const type = document.querySelector('#type');
const locationField = document.querySelector('#location');
const applyDialog = document.querySelector('#applyDialog');
const showPetDetails = initPetDetails(openApplication);
let searchTimer;

// Membaca filter dari halaman, meminta hasil ke API, lalu menggambar kartu hewan.
async function renderPets() {
    const params = new URLSearchParams();

    if (query.value.trim()) params.set('q', query.value.trim());
    if (type.value) params.set('type', type.value);
    if (locationField.value) params.set('location', locationField.value);

    try {
        const { pets } = await api(`/api/pets?${params}`);
        document.querySelector('#resultCount').textContent = `${pets.length} pets available`;

        grid.innerHTML = pets.length
            ? pets.map(pet => `
                <article class="card">
                    <button class="pet-art-trigger" type="button" data-view-pet="${pet.id}"
                        aria-label="View details for ${escapeHtml(pet.name)}">
                        <div class="pet-art ${petArtClass(pet.type)}">
                            <span class="tag">Ready for adoption</span>
                            ${petImage(pet)}
                        </div>
                    </button>
                    <div class="pet-info">
                        <div class="pet-title">
                            <h3>${escapeHtml(pet.name)}</h3>
                            <span class="badge">${pet.sex === 'Jantan' ? 'Male' : 'Female'}</span>
                        </div>
                        <div class="meta">
                            ${escapeHtml(pet.breed)} · ${escapeHtml(pet.age)} · ${petTypeLabel(pet.type)}
                        </div>
                        <div class="card-bottom">
                            <span class="location">⌖ ${escapeHtml(pet.location)}</span>
                            <button class="button secondary" data-pet="${pet.id}">
                                Apply to adopt
                            </button>
                        </div>
                    </div>
                </article>
            `).join('')
            : '<div class="empty">No pets match those filters. Try a different search.</div>';

        grid.querySelectorAll('[data-pet]').forEach(button => {
            button.addEventListener('click', () => openApplication(Number(button.dataset.pet)));
        });
        grid.querySelectorAll('[data-view-pet]').forEach(button => {
            button.addEventListener('click', () => {
                const pet = pets.find(item => item.id === Number(button.dataset.viewPet));
                if (pet) showPetDetails(pet);
            });
        });
    } catch (error) {
        grid.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
    }
}

// Membuka formulir adopsi untuk hewan terpilih; pengguna harus login terlebih dahulu.
async function openApplication(petId) {
    if (!window.temanpawUser) {
        location.href = '/login.html';
        return;
    }

    const { pets } = await api('/api/pets?all=1');
    const pet = pets.find(item => item.id === petId);
    if (!pet) {
        toast('Pet not found.');
        return;
    }

    document.querySelector('#applyPet').textContent =
        `Application for ${pet.name} · ${petTypeLabel(pet.type)} (${pet.location})`;
    document.querySelector('#applyForm [name="petId"]').value = String(petId);
    applyDialog.showModal();
}

document.querySelector('#cancelApply').addEventListener('click', () => {
    applyDialog.close();
});

// Mengirim jawaban adopter ke server dan memperbarui daftar setelah berhasil.
document.querySelector('#applyForm').addEventListener('submit', async event => {
    event.preventDefault();

    const form = event.currentTarget;
    const application = Object.fromEntries(new FormData(form));
    application.petId = Number(application.petId);

    try {
        await api('/api/applications', {
            method: 'POST',
            body: JSON.stringify(application),
        });
        applyDialog.close();
        form.reset();
        toast('Your application has been submitted.');
        renderPets();
    } catch (error) {
        toast(error.message);
    }
});

query.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderPets, 200);
});
type.addEventListener('change', renderPets);
locationField.addEventListener('change', renderPets);
renderPets();
