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

function getWhatsAppLink(item) {
    const message = `Hi Loop Thrift! I would like to ask about ${item.name}, priced at ${formatPrice(item.price)}. Is it available?`;
    return `https://wa.me/254790152302?text=${encodeURIComponent(message)}`;
}

async function renderProducts(containerId, category) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '<div class="empty-inventory"><p>Loading available clothing…</p></div>';
    try {
        const products = await getInventory();
        const items = products.filter(item => !category || item.category === category);
        if (!items.length) {
            container.innerHTML = '<div class="empty-inventory"><h3>New stock coming soon</h3><p>Please check back or contact us on WhatsApp.</p></div>';
            return;
        }
        container.innerHTML = items.map(item => `
            <article class="product-card">
                <div class="product-image">${item.image ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}">` : ""}</div>
                <div class="product-info">
                    <h3>${escapeHtml(item.name)}</h3>
                    <p>${formatPrice(item.price)}</p>
                    ${item.size ? `<small>Size: ${escapeHtml(item.size)}</small>` : ""}
                    <a class="whatsapp-order" href="${getWhatsAppLink(item)}" target="_blank" rel="noopener">Order on WhatsApp</a>
                </div>
            </article>
        `).join("");
    } catch (error) {
        container.innerHTML = `<div class="empty-inventory"><h3>Unable to load stock</h3><p>${escapeHtml(error.message)}</p></div>`;
    }
}
