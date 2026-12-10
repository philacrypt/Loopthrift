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

function showAdmin() {
    loginWrap.hidden = true;
    loginHero.hidden = true;
    adminApp.hidden = false;
    loadAdminItems();
    loadAdminOrders();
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
                <div><strong>${escapeHtml(item.name)}</strong><span>${formatPrice(item.price)} · ${escapeHtml(item.category)}</span><span>${escapeHtml(item.size || "No size listed")} · ${item.reserved ? "On order" : item.available ? "Available" : "Unavailable"}</span></div>
                <div class="admin-actions"><button type="button" data-edit="${escapeHtml(item.id)}">EDIT</button><button type="button" data-delete="${escapeHtml(item.id)}">DELETE</button></div>
            </article>
        `).join("");
    } catch (error) {
        showAdminMessage(error.message, true);
        if (error.message.includes("Sign in")) location.reload();
    }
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
            const actions = order.status === "pending"
                ? `<button type="button" data-order-status="confirmed" data-order-id="${escapeHtml(order.id)}">CONFIRM</button><button type="button" data-order-status="cancelled" data-order-id="${escapeHtml(order.id)}">CANCEL</button>`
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
                    <p><strong>Items total:</strong> ${formatPrice(order.subtotal)} · delivery fee to confirm</p>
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
            available: document.getElementById("itemAvailable").checked
        };
        if (imageInput.files.length) item.image = await readImage(imageInput.files[0]);
        await apiRequest(id ? `/api/admin/products/${encodeURIComponent(id)}` : "/api/admin/products", {
            method: id ? "PUT" : "POST",
            body: JSON.stringify(item)
        });
        inventoryForm.reset();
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
    if (editButton) {
        try {
            const item = (await getInventory(true)).find(product => product.id === editButton.dataset.edit);
            if (!item) throw new Error("Item no longer exists. Refresh the inventory.");
            document.getElementById("itemId").value = item.id;
            document.getElementById("itemName").value = item.name;
            document.getElementById("itemPrice").value = item.price;
            document.getElementById("itemCategory").value = item.category;
            document.getElementById("itemSize").value = item.size || "";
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
        showAdminMessage(`Order ${button.dataset.orderStatus}.`);
        await Promise.all([loadAdminOrders(), loadAdminItems()]);
    } catch (error) {
        showAdminMessage(error.message, true);
        button.disabled = false;
    }
});

document.getElementById("cancelEdit").addEventListener("click", () => {
    inventoryForm.reset();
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
