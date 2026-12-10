const menuButton = document.getElementById("menuButton");
const navLeft = document.getElementById("navLeft");
const navRight = document.getElementById("navRight");

if (menuButton) {
    menuButton.addEventListener("click", () => {
        navLeft.classList.toggle("show");
        navRight.classList.toggle("show");
    });
}

document.querySelectorAll(".nav a").forEach(link => {
    link.addEventListener("click", () => {
        navLeft.classList.remove("show");
        navRight.classList.remove("show");
    });
});

if (!document.querySelector('link[rel="icon"]')) {
    const favicon = document.createElement("link");
    favicon.rel = "icon";
    favicon.href = "favicon.svg";
    document.head.appendChild(favicon);
}

const CART_STORAGE_KEY = "joyThriftCart";

function readCart() {
    const stored = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!stored) return [];
    const cart = JSON.parse(stored);
    if (!Array.isArray(cart) || cart.some(item => !item || typeof item.id !== "string")) {
        throw new Error("Your saved cart is invalid. Clear your browser's saved cart and try again.");
    }
    return cart;
}

function saveCart(cart) {
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    updateCartCount();
    window.dispatchEvent(new Event("cart:updated"));
}

function updateCartCount() {
    const count = document.getElementById("mobileCartCount");
    try {
        const total = readCart().length;
        if (count) {
            count.textContent = String(total);
            count.hidden = total === 0;
        }
        const desktopCount = document.getElementById("desktopCartCount");
        if (desktopCount) desktopCount.textContent = total ? ` (${total})` : "";
    } catch {
        if (count) {
            count.textContent = "!";
            count.hidden = false;
            count.setAttribute("aria-label", "Cart needs attention");
        }
        const desktopCount = document.getElementById("desktopCartCount");
        if (desktopCount) desktopCount.textContent = " (!)";
    }
}

window.cartStore = {
    getItems: readCart,
    add(id) {
        if (typeof id !== "string" || !id) throw new Error("This item cannot be added to the cart.");
        const cart = readCart();
        if (cart.some(item => item.id === id)) return false;
        cart.push({ id });
        saveCart(cart);
        return true;
    },
    remove(id) {
        saveCart(readCart().filter(item => item.id !== id));
    },
    clear() {
        saveCart([]);
    }
};

function showCartToast(message) {
    let toast = document.getElementById("cartActionToast");
    if (!toast) {
        toast = document.createElement("p");
        toast.id = "cartActionToast";
        toast.className = "cart-toast";
        toast.setAttribute("role", "status");
        document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(toast.hideTimer);
    toast.hideTimer = window.setTimeout(() => toast.classList.remove("visible"), 2500);
}

if (!window.location.pathname.startsWith("/admin")) {
    const currentPath = window.location.pathname;
    const desktopNav = document.querySelector(".nav-right");
    if (desktopNav) {
        const cartLink = document.createElement("a");
        cartLink.href = "/cart.html";
        cartLink.innerHTML = 'CART<span id="desktopCartCount"></span>';
        desktopNav.appendChild(cartLink);
    }

    const tabs = [
        { href: "/index.html", label: "Home", icon: "⌂", active: currentPath === "/" || currentPath === "/index.html" },
        { href: "/shop.html", label: "Shop", icon: "◇", active: currentPath === "/shop.html" || currentPath.startsWith("/category-") || currentPath === "/new-in.html" || currentPath === "/search.html" },
        { href: "/categories.html", label: "Categories", icon: "▦", active: currentPath === "/categories.html" },
        { href: "/cart.html", label: "Cart", icon: "🛒", active: currentPath === "/cart.html", cart: true }
    ];
    const bottomNav = document.createElement("nav");
    bottomNav.className = "mobile-tabs";
    bottomNav.setAttribute("aria-label", "Quick navigation");
    bottomNav.innerHTML = tabs.map(tab => `
        <a class="mobile-tab${tab.active ? " active" : ""}" href="${tab.href}"${tab.active ? ' aria-current="page"' : ""}>
            <span class="mobile-tab-icon" aria-hidden="true">${tab.icon}</span>
            <span>${tab.label}</span>
            ${tab.cart ? '<span id="mobileCartCount" class="cart-count" hidden></span>' : ""}
        </a>
    `).join("");
    document.body.appendChild(bottomNav);
    document.body.classList.add("has-mobile-tabs");
    updateCartCount();
}

document.addEventListener("click", event => {
    const button = event.target.closest("[data-add-to-cart]");
    if (!button) return;
    try {
        const added = window.cartStore.add(button.dataset.addToCart);
        showCartToast(added ? "Added to your cart." : "This item is already in your cart.");
    } catch (error) {
        showCartToast(error.message);
    }
});
