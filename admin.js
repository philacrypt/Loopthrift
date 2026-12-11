const loginForm = document.getElementById("loginForm");
const loginWrap = document.getElementById("loginWrap");
const loginHero = document.getElementById("loginHero");
const loginMessage = document.getElementById("loginMessage");
const adminApp = document.getElementById("adminApp");
const inventoryForm = document.getElementById("inventoryForm");
const imageInput = document.getElementById("itemImage");
const itemList = document.getElementById("adminItems");
const orderList = document.getElementById("adminOrders");
const adminMessage = document.getElementById("adminMessage");
const customerList = document.getElementById("adminCustomers");
const reviewList = document.getElementById("adminReviews");
const activityList = document.getElementById("adminActivity");
const shopSettingsForm = document.getElementById("shopSettingsForm");
const itemOnOffer = document.getElementById("itemOnOffer");
const itemOfferPrice = document.getElementById("itemOfferPrice");
let selectedStoreLocation = null;
let adminStoreMap = null;

function updateOfferPriceField() {
    itemOfferPrice.required = itemOnOffer.checked;
    itemOfferPrice.disabled = !itemOnOffer.checked;
}

itemOnOffer.addEventListener("change", updateOfferPriceField);
updateOfferPriceField();

function showAdmin() {
    loginWrap.hidden = true;
    loginHero.hidden = true;
    adminApp.hidden = false;
    loadAdminItems();
    loadAdminOrders();
    loadAdminCustomers();
    loadAdminReviews();
    loadAdminActivity();
    loadShopSettings();
}

function showAdminMessage(message, isError = false) {
    adminMessage.textContent = message;
    adminMessage.classList.toggle("admin-error", isError);
}

async function loadAdminItems() {
    itemList.innerHTML = "<p>Loading inventory…</p>";
    try {
        const items = await getInventory(true);
        if (!items.length) {
            itemList.innerHTML = "<p>No clothing items have been added.</p>";
            return;
        }
        itemList.innerHTML = items.map(item => `
            <article class="admin-item">
                ${item.image ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}">` : '<div class="admin-no-image">No photo</div>'}
                <div>
                    <strong>${escapeHtml(item.name)}</strong>
                    <span>${formatProductPrice(item)} · ${escapeHtml(item.category)}</span>
                    <span>${escapeHtml(item.size || "No size listed")}</span>
                    ${item.reserved ? '<span>Customer order request</span>' : ""}
                    <small class="admin-stock-state">${escapeHtml(item.status === "sold" ? "Sold" : item.available === false ? "Unavailable" : "Available")}</small>
                </div>
                <div class="admin-actions">
                    <button type="button" data-edit="${escapeHtml(item.id)}">EDIT</button>
                    ${item.status === "sold"
                        ? `<button type="button" data-stock-status="available" data-product-id="${escapeHtml(item.id)}">RELIST</button>`
                        : `<button type="button" data-stock-status="sold" data-product-id="${escapeHtml(item.id)}">MARK SOLD</button>`}
                    <button type="button" data-delete="${escapeHtml(item.id)}">DELETE</button>
                </div>
            </article>
        `).join("");
    } catch (error) {
        showAdminMessage(error.message, true);
        if (error.message.includes("Sign in")) location.reload();
    }
}

async function loadAdminCustomers() {
    customerList.innerHTML = "<p>Loading customers…</p>";
    try {
        const customers = await apiRequest("/api/admin/customers");
        customerList.innerHTML = customers.length
            ? customers.map(customer => `
                <article class="customer-card">
                    <strong>${escapeHtml(customer.name)}</strong>
                    <p><a href="tel:${escapeHtml(customer.phone)}">${escapeHtml(customer.phone)}</a></p>
                    <p>${customer.orderCount} ${customer.orderCount === 1 ? "order" : "orders"}</p>
                    <small>First: ${escapeHtml(new Date(customer.firstOrderAt).toLocaleDateString())} · Latest: ${escapeHtml(new Date(customer.lastOrderAt).toLocaleDateString())}</small>
                    <ul>${customer.orders.map(order => `<li>${escapeHtml(order.reference)} · ${escapeHtml(order.status)} · ${formatPrice(order.subtotal)}</li>`).join("")}</ul>
                </article>
            `).join("")
            : "<p>Customer records will appear here after the first order.</p>";
    } catch (error) {
        customerList.innerHTML = `<p class="admin-error">${escapeHtml(error.message)}</p>`;
    }
}

async function loadAdminReviews() {
    reviewList.innerHTML = "<p>Loading reviews…</p>";
    try {
        const reviews = await apiRequest("/api/admin/reviews");
        reviewList.innerHTML = reviews.length
            ? reviews.map(review => `
                <article class="admin-review-card">
                    <strong>${escapeHtml(review.customerName)}</strong>
                    <p class="review-stars">${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)}</p>
                    <p>${escapeHtml(review.message)}</p>
                    <small>${escapeHtml(new Date(review.createdAt).toLocaleString())}</small>
                    <div class="admin-actions"><button type="button" data-delete-review="${escapeHtml(review.id)}">DELETE REVIEW</button></div>
                </article>
            `).join("")
            : "<p>No reviews yet.</p>";
    } catch (error) {
        reviewList.innerHTML = `<p class="admin-error">${escapeHtml(error.message)}</p>`;
    }
}

async function loadAdminActivity() {
    activityList.innerHTML = "<p>Loading activity…</p>";
    try {
        const activity = await apiRequest("/api/admin/activity");
        activityList.innerHTML = activity.length
            ? activity.map(entry => `
                <article class="activity-item">
                    <strong>${escapeHtml(entry.message)}</strong>
                    <p><small>${escapeHtml(new Date(entry.createdAt).toLocaleString())} · ${escapeHtml(entry.type.replaceAll("_", " "))}</small></p>
                </article>
            `).join("")
            : "<p>Activity will appear here.</p>";
    } catch (error) {
        activityList.innerHTML = `<p class="admin-error">${escapeHtml(error.message)}</p>`;
    }
}

async function loadShopSettings() {
    try {
        const settings = await apiRequest("/api/admin/settings");
        selectedStoreLocation = settings.storeLocation;
        document.getElementById("freeDeliveryRadiusKm").value = settings.freeDeliveryRadiusKm;
        updateMapCoordinates();
        adminStoreMap = createStoreMap("adminStoreMap", settings, true, location => {
            selectedStoreLocation = location;
            updateMapCoordinates();
        });
    } catch (error) {
        document.getElementById("shopSettingsMessage").textContent = error.message;
    }
}

function updateMapCoordinates() {
    const output = document.getElementById("adminMapCoordinates");
    output.textContent = selectedStoreLocation
        ? `Selected: ${selectedStoreLocation.latitude.toFixed(5)}, ${selectedStoreLocation.longitude.toFixed(5)}`
        : "No shop location has been saved yet. Click the exact shop location on the map.";
}

function getOrderUpdateLink(order) {
    if (!["confirmed", "cancelled", "delivered"].includes(order.status)) return "";
    const phone = String(order.customer.phone).replace(/\D/g, "");
    if (!phone) return "";
    const message = order.status === "cancelled"
        ? `Hi ${order.customer.name}, we’re sorry, but your JOY THRIFT order ${order.reference} has been cancelled. Please contact us if you need help.`
        : order.status === "delivered"
            ? `Hi ${order.customer.name}, your JOY THRIFT order ${order.reference} has been marked delivered. Thank you for shopping with us!`
            : `Hi ${order.customer.name}, your JOY THRIFT order ${order.reference} is approved and confirmed. Items total: ${formatPrice(order.subtotal)}. ${order.deliveryFeeStatus === "free" ? "Delivery is free." : order.deliveryFee !== null && order.deliveryFee !== undefined ? `Delivery fee: ${formatPrice(order.deliveryFee)}.` : "We will confirm your delivery fee shortly."}`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

async function loadAdminOrders() {
    orderList.innerHTML = "<p>Loading orders…</p>";
    try {
        const orders = await apiRequest("/api/admin/orders");
        if (!orders.length) {
            orderList.innerHTML = "<p>No customer orders yet.</p>";
            return;
        }
        orderList.innerHTML = orders.map(order => {
            const paymentLabels = {
                mpesa: "M-Pesa",
                cash_pickup: "Cash at pickup",
                pay_on_delivery: "Pay on delivery"
            };
            const paymentMethod = paymentLabels[order.paymentMethod] || "Not recorded";
            const deliveryFeeLabel = order.paymentMethod === "cash_pickup"
                ? "Pickup — no delivery fee"
                : order.deliveryFeeStatus === "free"
                    ? "Free delivery"
                    : order.deliveryFee === null || order.deliveryFee === undefined
                        ? "Fee needed — set a quote below"
                        : `KSh ${Number(order.deliveryFee).toLocaleString("en-KE")}`;
            const customerPhone = String(order.customer.phone).replace(/\D/g, "");
            const orderUpdateLink = getOrderUpdateLink(order);
            const deliveryQuoteMessage = encodeURIComponent(
                `Hi ${order.customer.name}, the delivery fee for order ${order.reference} is KSh ${Number(order.deliveryFee || 0).toLocaleString("en-KE")}. Please reply to confirm.`
            );
            const actions = order.status === "pending"
                ? `<button type="button" data-order-status="confirmed" data-order-id="${escapeHtml(order.id)}">APPROVE ORDER</button><button type="button" data-order-status="cancelled" data-order-id="${escapeHtml(order.id)}">CANCEL</button>`
                : order.status === "confirmed"
                    ? `<button type="button" data-order-status="delivered" data-order-id="${escapeHtml(order.id)}">MARK DELIVERED</button><button type="button" data-order-status="cancelled" data-order-id="${escapeHtml(order.id)}">CANCEL</button>`
                    : "";
            return `
                <article class="order-card">
                    <div class="order-card-header">
                        <strong>Order ${escapeHtml(order.reference)}</strong>
                        <span class="order-status">${escapeHtml(order.status)}</span>
                    </div>
                    <p>${escapeHtml(new Date(order.createdAt).toLocaleString())}</p>
                    <p><strong>${escapeHtml(order.customer.name)}</strong> · <a href="tel:${escapeHtml(order.customer.phone)}">${escapeHtml(order.customer.phone)}</a></p>
                    <p><strong>${order.paymentMethod === "cash_pickup" ? "Pickup area" : "Delivery address"}:</strong> ${escapeHtml(order.customer.address || (order.paymentMethod === "cash_pickup" ? "To arrange" : "Not provided"))}</p>
                    <p><strong>Payment method:</strong> ${escapeHtml(paymentMethod)}</p>
                    ${order.customer.notes ? `<p><strong>Note:</strong> ${escapeHtml(order.customer.notes)}</p>` : ""}
                    <ul>${order.items.map(item => `<li>${escapeHtml(item.name)} — ${formatPrice(item.price)}</li>`).join("")}</ul>
                    <p><strong>Items total:</strong> ${formatPrice(order.subtotal)}</p>
                    <p><strong>Delivery fee:</strong> ${escapeHtml(deliveryFeeLabel)}${order.distanceKm !== null && order.distanceKm !== undefined ? ` · ${escapeHtml(order.distanceKm)} km from shop` : ""}</p>
                    ${order.paymentMethod !== "cash_pickup" && order.deliveryFeeStatus !== "free" ? `
                        <form class="order-delivery-fee" data-order-fee-form="${escapeHtml(order.id)}">
                            <label>Set delivery fee (KSh)<input type="number" min="0" step="1" required value="${order.deliveryFee === null || order.deliveryFee === undefined ? "" : escapeHtml(order.deliveryFee)}"></label>
                            <button type="submit">SAVE FEE</button>
                        </form>
                    ` : ""}
                    ${order.deliveryFeeStatus === "quoted" && customerPhone
                        ? `<p><a href="https://wa.me/${customerPhone}?text=${deliveryQuoteMessage}" target="_blank" rel="noopener">SEND FEE TO CUSTOMER ON WHATSAPP</a></p>`
                        : ""}
                    ${orderUpdateLink ? `<p><a class="order-update-whatsapp" href="${orderUpdateLink}" target="_blank" rel="noopener">SEND ${order.status === "confirmed" ? "APPROVAL" : order.status === "cancelled" ? "CANCELLATION" : "DELIVERY"} UPDATE ON WHATSAPP</a></p>` : ""}
                    ${actions ? `<div class="admin-actions">${actions}</div>` : ""}
                </article>
            `;
        }).join("");
    } catch (error) {
        orderList.innerHTML = `<p class="admin-error">${escapeHtml(error.message)}</p>`;
    }
}

function readImage(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("Could not read the selected image."));
        reader.readAsDataURL(file);
    });
}

async function checkSession() {
    try {
        const result = await apiRequest("/api/admin/session");
        if (result.authenticated) showAdmin();
    } catch (error) {
        loginMessage.textContent = error.message;
        loginMessage.hidden = false;
    }
}

loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = loginForm.querySelector('button[type="submit"]');
    button.disabled = true;
    loginMessage.hidden = true;
    try {
        await apiRequest("/api/admin/login", {
            method: "POST",
            body: JSON.stringify({ password: document.getElementById("adminPassword").value })
        });
        loginForm.reset();
        showAdmin();
    } catch (error) {
        loginMessage.textContent = error.message;
        loginMessage.hidden = false;
    } finally {
        button.disabled = false;
    }
});

inventoryForm.addEventListener("submit", async event => {
    event.preventDefault();
    const saveButton = document.getElementById("saveItem");
    const id = document.getElementById("itemId").value;
    saveButton.disabled = true;
    showAdminMessage("");
    try {
        const item = {
            name: document.getElementById("itemName").value.trim(),
            price: Number(document.getElementById("itemPrice").value),
            category: document.getElementById("itemCategory").value,
            size: document.getElementById("itemSize").value.trim(),
            offerPrice: itemOnOffer.checked ? Number(itemOfferPrice.value) : null,
            available: document.getElementById("itemAvailable").checked
        };
        if (imageInput.files.length) item.image = await readImage(imageInput.files[0]);
        await apiRequest(id ? `/api/admin/products/${encodeURIComponent(id)}` : "/api/admin/products", {
            method: id ? "PUT" : "POST",
            body: JSON.stringify(item)
        });
        inventoryForm.reset();
        updateOfferPriceField();
        document.getElementById("itemId").value = "";
        document.getElementById("itemAvailable").checked = true;
        document.getElementById("cancelEdit").hidden = true;
        saveButton.textContent = "SAVE ITEM";
        showAdminMessage(id ? "Item updated." : "Item added.");
        await loadAdminItems();
    } catch (error) {
        showAdminMessage(error.message, true);
    } finally {
        saveButton.disabled = false;
    }
});

itemList.addEventListener("click", async event => {
    const editButton = event.target.closest("[data-edit]");
    const deleteButton = event.target.closest("[data-delete]");
    const stockButton = event.target.closest("[data-stock-status]");
    if (editButton) {
        try {
            const item = (await getInventory(true)).find(product => product.id === editButton.dataset.edit);
            if (!item) throw new Error("Item no longer exists. Refresh the inventory.");
            document.getElementById("itemId").value = item.id;
            document.getElementById("itemName").value = item.name;
            document.getElementById("itemPrice").value = item.price;
            document.getElementById("itemCategory").value = item.category;
            document.getElementById("itemSize").value = item.size || "";
            itemOnOffer.checked = item.offerPrice !== null && item.offerPrice !== undefined && item.offerPrice !== "";
            itemOfferPrice.disabled = !itemOnOffer.checked;
            itemOfferPrice.required = itemOnOffer.checked;
            itemOfferPrice.value = itemOnOffer.checked ? item.offerPrice : "";
            document.getElementById("itemAvailable").checked = item.available;
            document.getElementById("cancelEdit").hidden = false;
            document.getElementById("saveItem").textContent = "UPDATE ITEM";
            inventoryForm.scrollIntoView({ behavior: "smooth" });
        } catch (error) {
            showAdminMessage(error.message, true);
        }
    }
    if (deleteButton && window.confirm("Delete this item?")) {
        try {
            await apiRequest(`/api/admin/products/${encodeURIComponent(deleteButton.dataset.delete)}`, { method: "DELETE" });
            showAdminMessage("Item deleted.");
            await loadAdminItems();
        } catch (error) {
            showAdminMessage(error.message, true);
        }
    }
    if (stockButton) {
        stockButton.disabled = true;
        try {
            await apiRequest(`/api/admin/products/${encodeURIComponent(stockButton.dataset.productId)}`, {
                method: "PATCH",
                body: JSON.stringify({ status: stockButton.dataset.stockStatus })
            });
            showAdminMessage(stockButton.dataset.stockStatus === "sold" ? "Item marked sold." : "Item is available in the shop again.");
            await Promise.all([loadAdminItems(), loadAdminActivity()]);
        } catch (error) {
            showAdminMessage(error.message, true);
            stockButton.disabled = false;
        }
    }
});

orderList.addEventListener("click", async event => {
    const button = event.target.closest("[data-order-status]");
    if (!button) return;
    button.disabled = true;
    try {
        await apiRequest(`/api/admin/orders/${encodeURIComponent(button.dataset.orderId)}`, {
            method: "PATCH",
            body: JSON.stringify({ status: button.dataset.orderStatus })
        });
        showAdminMessage(`Order ${button.dataset.orderStatus}. Send the buyer the WhatsApp update from the order card.`);
        await Promise.all([loadAdminOrders(), loadAdminItems(), loadAdminCustomers(), loadAdminActivity()]);
    } catch (error) {
        showAdminMessage(error.message, true);
        button.disabled = false;
    }
});

orderList.addEventListener("submit", async event => {
    const form = event.target.closest("[data-order-fee-form]");
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    const deliveryFee = Number(form.querySelector("input").value);
    button.disabled = true;
    try {
        await apiRequest(`/api/admin/orders/${encodeURIComponent(form.dataset.orderFeeForm)}`, {
            method: "PATCH",
            body: JSON.stringify({ deliveryFee })
        });
        showAdminMessage("Delivery fee saved. You can now send it to the customer on WhatsApp.");
        await Promise.all([loadAdminOrders(), loadAdminActivity()]);
    } catch (error) {
        showAdminMessage(error.message, true);
        button.disabled = false;
    }
});

shopSettingsForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = shopSettingsForm.querySelector('button[type="submit"]');
    const settingsMessage = document.getElementById("shopSettingsMessage");
    button.disabled = true;
    settingsMessage.textContent = "";
    try {
        const settings = await apiRequest("/api/admin/settings", {
            method: "PUT",
            body: JSON.stringify({
                storeLocation: selectedStoreLocation,
                freeDeliveryRadiusKm: Number(document.getElementById("freeDeliveryRadiusKm").value)
            })
        });
        selectedStoreLocation = settings.storeLocation;
        updateMapCoordinates();
        showAdminMessage("Shop location and delivery radius saved.");
        settingsMessage.textContent = "Saved. The map pin and free-delivery radius are now public.";
        await loadAdminActivity();
    } catch (error) {
        settingsMessage.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});

document.getElementById("freeDeliveryRadiusKm").addEventListener("input", event => {
    if (adminStoreMap) adminStoreMap.setRadius(event.target.value);
});

reviewList.addEventListener("click", async event => {
    const button = event.target.closest("[data-delete-review]");
    if (!button || !window.confirm("Delete this review?")) return;
    button.disabled = true;
    try {
        await apiRequest(`/api/admin/reviews/${encodeURIComponent(button.dataset.deleteReview)}`, {
            method: "DELETE"
        });
        showAdminMessage("Review deleted.");
        await Promise.all([loadAdminReviews(), loadAdminActivity()]);
    } catch (error) {
        showAdminMessage(error.message, true);
        button.disabled = false;
    }
});

document.getElementById("cancelEdit").addEventListener("click", () => {
    inventoryForm.reset();
    updateOfferPriceField();
    document.getElementById("itemId").value = "";
    document.getElementById("itemAvailable").checked = true;
    document.getElementById("cancelEdit").hidden = true;
    document.getElementById("saveItem").textContent = "SAVE ITEM";
});

document.getElementById("logoutButton").addEventListener("click", async () => {
    try {
        await apiRequest("/api/admin/logout", { method: "POST", body: "{}" });
        location.reload();
    } catch (error) {
        showAdminMessage(error.message, true);
    }
});

checkSession();
