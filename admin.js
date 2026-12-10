const loginForm = document.getElementById("loginForm");
const loginWrap = document.getElementById("loginWrap");
const loginHero = document.getElementById("loginHero");
const loginMessage = document.getElementById("loginMessage");
const adminApp = document.getElementById("adminApp");
const inventoryForm = document.getElementById("inventoryForm");
const imageInput = document.getElementById("itemImage");
const itemList = document.getElementById("adminItems");
const adminMessage = document.getElementById("adminMessage");

function showAdmin() {
    loginWrap.hidden = true;
    loginHero.hidden = true;
    adminApp.hidden = false;
    loadAdminItems();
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
                <div><strong>${escapeHtml(item.name)}</strong><span>${formatPrice(item.price)} · ${escapeHtml(item.category)}</span><span>${escapeHtml(item.size || "No size listed")} · ${item.available ? "Available" : "Unavailable"}</span></div>
                <div class="admin-actions"><button type="button" data-edit="${escapeHtml(item.id)}">EDIT</button><button type="button" data-delete="${escapeHtml(item.id)}">DELETE</button></div>
            </article>
        `).join("");
    } catch (error) {
        showAdminMessage(error.message, true);
        if (error.message.includes("Sign in")) location.reload();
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
