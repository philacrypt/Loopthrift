async function apiRequest(path, options = {}) {
    const response = await fetch(path, {
        credentials: "same-origin",
        ...options,
        headers: {
            ...(options.body ? { "Content-Type": "application/json" } : {}),
            ...options.headers
        }
    });
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
        throw new Error(
            `The API at ${path} returned HTML instead of JSON (HTTP ${response.status}). ` +
            "Run the site with its Node server using npm start; static hosting does not provide the API."
        );
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Request failed.");
    return data;
}

async function getInventory(admin = false) {
    return apiRequest(admin ? "/api/admin/products" : "/api/products");
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);
}

function formatPrice(price) {
    return `KSh ${Number(price).toLocaleString("en-KE")}`;
}

function getProductPrice(item) {
    const hasOffer = item.offerPrice !== null && item.offerPrice !== undefined && item.offerPrice !== "";
    const offerPrice = hasOffer ? Number(item.offerPrice) : NaN;
    return Number.isFinite(offerPrice) && offerPrice >= 0 && offerPrice < Number(item.price)
        ? offerPrice
        : Number(item.price);
}

function formatProductPrice(item) {
    const price = getProductPrice(item);
    if (price < Number(item.price)) {
        return `<span class="offer-price">${formatPrice(price)}</span> <del>${formatPrice(item.price)}</del>`;
    }
    return formatPrice(price);
}

function getWhatsAppLink(item) {
    const message = `Hi Joy Thrift! I would like to ask about ${item.name}, priced at ${formatPrice(item.price)}. Is it available?`;
    return `https://wa.me/254790152302?text=${encodeURIComponent(message)}`;
}

const productCatalog = new Map();

function renderProductCard(item) {
    productCatalog.set(item.id, item);
    const id = escapeHtml(item.id);
    const name = escapeHtml(item.name);
    return `
        <article class="product-card">
            <button class="product-open" type="button" data-open-product="${id}" aria-label="View ${name} details">
                <span class="product-image">
                    ${item.image
                        ? `<img src="${escapeHtml(item.image)}" alt="${name}">`
                        : '<span class="product-image-placeholder">Photo coming soon</span>'}
                </span>
                <span class="product-open-hint">VIEW DETAILS</span>
            </button>
            <div class="product-info">
                <h3><button class="product-name" type="button" data-open-product="${id}">${name}</button></h3>
                <p>${formatProductPrice(item)}</p>
                ${getProductPrice(item) < Number(item.price) ? '<span class="offer-badge">ON OFFER</span>' : ""}
                ${item.size ? `<small>${escapeHtml(item.size)}</small>` : ""}
                <button class="add-to-cart" type="button" data-add-to-cart="${id}">ADD TO CART</button>
            </div>
        </article>
    `;
}

function openProductDetails(id) {
    const item = productCatalog.get(id);
    if (!item) return;

    let dialog = document.getElementById("productDetailsDialog");
    if (!dialog) {
        dialog = document.createElement("dialog");
        dialog.id = "productDetailsDialog";
        dialog.className = "product-dialog";
        dialog.addEventListener("click", event => {
            if (event.target === dialog) dialog.close();
        });
        document.body.appendChild(dialog);
    }

    dialog.innerHTML = `
        <button class="product-dialog-close" type="button" data-close-product aria-label="Close product details">×</button>
        <div class="product-dialog-layout">
            <div class="product-dialog-image">
                ${item.image
                    ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}">`
                    : '<span class="product-image-placeholder">Photo coming soon</span>'}
            </div>
            <div class="product-dialog-info">
                <p class="hero-kicker">${escapeHtml(item.category)}</p>
                <h2 id="productDialogTitle">${escapeHtml(item.name)}</h2>
                <p class="product-dialog-price">${formatProductPrice(item)}</p>
                ${getProductPrice(item) < Number(item.price) ? '<span class="offer-badge">ON OFFER</span>' : ""}
                ${item.size ? `<p><strong>Size / condition:</strong> ${escapeHtml(item.size)}</p>` : ""}
                <button class="add-to-cart" type="button" data-add-to-cart="${escapeHtml(item.id)}">ADD TO CART</button>
                <button class="cart-button product-buy-now" type="button" data-buy-now="${escapeHtml(item.id)}">BUY NOW</button>
            </div>
        </div>
    `;
    dialog.setAttribute("aria-labelledby", "productDialogTitle");
    dialog.showModal();
}

document.addEventListener("click", event => {
    const closeButton = event.target.closest("[data-close-product]");
    if (closeButton) {
        closeButton.closest("dialog").close();
        return;
    }

    const detailsButton = event.target.closest("[data-open-product]");
    if (detailsButton) {
        openProductDetails(detailsButton.dataset.openProduct);
        return;
    }

    const buyButton = event.target.closest("[data-buy-now]");
    if (buyButton) {
        try {
            window.cartStore.add(buyButton.dataset.buyNow);
            window.location.href = "/cart.html";
        } catch (error) {
            showCartToast(error.message);
        }
    }
});

async function renderProducts(containerId, category, offersOnly = false) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '<div class="empty-inventory"><p>Loading available clothing…</p></div>';
    try {
        const products = await getInventory();
        const items = products.filter(item =>
            (!category || item.category === category) &&
            (!offersOnly || getProductPrice(item) < Number(item.price))
        );
        if (!items.length) {
            container.innerHTML = '<div class="empty-inventory"><h3>New stock coming soon</h3><p>Please check back or contact us on WhatsApp.</p></div>';
            return;
        }
        items.forEach(item => productCatalog.set(item.id, item));
        container.innerHTML = items.map(renderProductCard).join("");
    } catch (error) {
        container.innerHTML = `<div class="empty-inventory"><h3>Unable to load stock</h3><p>${escapeHtml(error.message)}</p></div>`;
    }
}
