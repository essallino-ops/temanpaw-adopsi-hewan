// Mengambil data untuk beranda dan menampilkan hewan unggulan serta cerita adopter.
import { api, init, escapeHtml, petImage, petArtClass, initPetDetails } from './app.js';

await init();
const showPetDetails = initPetDetails();

// Muat hewan tersedia dan tampilkan paling banyak empat kartu di beranda.
const { pets } = await api('/api/pets');
const featuredPets = document.querySelector('#featuredPets');

featuredPets.innerHTML = pets.length
    ? pets.slice(0, 4).map(pet => `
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
                    ${escapeHtml(pet.breed)} · ${escapeHtml(pet.age)}
                </div>
                <div class="card-bottom">
                    <span class="location">⌖ ${escapeHtml(pet.location)}</span>
                    <a class="button secondary" href="/search.html">Get to know</a>
                </div>
            </div>
        </article>
    `).join('')
    : '<div class="empty">There are no pets available right now.</div>';

featuredPets.querySelectorAll('[data-view-pet]').forEach(button => {
    button.addEventListener('click', () => {
        const pet = pets.find(item => item.id === Number(button.dataset.viewPet));
        if (pet) showPetDetails(pet);
    });
});

// Tampilkan ulasan yang sudah disimpan setelah adopsi disetujui.
const { reviews } = await api('/api/reviews');
if (reviews.length) {
    document.querySelector('#reviews').innerHTML = reviews.map(review => `
        <article class="quote">
            <div class="stars">
                ${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}
            </div>
            <p>“${escapeHtml(review.story)}”</p>
            <b>${escapeHtml(review.name)}</b>
            <small> · TemanPaw family</small>
        </article>
    `).join('');
}
