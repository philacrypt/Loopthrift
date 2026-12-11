const reviewForm = document.getElementById("reviewForm");
const reviewList = document.getElementById("publicReviews");
const reviewStatus = document.getElementById("reviewMessageStatus");
const reviewProduct = document.getElementById("reviewProduct");

async function loadPublicReviews() {
    try {
        const reviews = await apiRequest("/api/reviews");
        reviewList.innerHTML = reviews.length
            ? reviews.map(review => `
                <article class="public-review-card">
                    <p class="review-stars" aria-label="${review.rating} out of 5 stars">${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)}</p>
                    <p>${escapeHtml(review.message)}</p>
                    <strong>${escapeHtml(review.name)}</strong>
                    ${review.productName ? `<small>${escapeHtml(review.productName)}</small>` : ""}
                </article>
            `).join("")
            : '<p class="review-empty">No reviews yet. Be the first to share your experience.</p>';
    } catch (error) {
        reviewList.innerHTML = `<p class="admin-error">${escapeHtml(error.message)}</p>`;
    }
}

async function loadReviewProducts() {
    try {
        const products = await getInventory();
        reviewProduct.insertAdjacentHTML("beforeend", products.map(product =>
            `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)}</option>`
        ).join(""));
    } catch (error) {
        reviewStatus.textContent = error.message;
    }
}

reviewForm.addEventListener("submit", async event => {
    event.preventDefault();
    const submitButton = reviewForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    reviewStatus.textContent = "";
    try {
        await apiRequest("/api/reviews", {
            method: "POST",
            body: JSON.stringify({
                name: document.getElementById("reviewName").value.trim(),
                rating: Number(document.getElementById("reviewRating").value),
                productId: reviewProduct.value,
                message: document.getElementById("reviewMessage").value.trim()
            })
        });
        reviewForm.reset();
        reviewStatus.textContent = "Thank you! Your review is now published.";
        await loadPublicReviews();
    } catch (error) {
        reviewStatus.textContent = error.message;
    } finally {
        submitButton.disabled = false;
    }
});

loadPublicReviews();
loadReviewProducts();
