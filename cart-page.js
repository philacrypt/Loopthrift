const cartItemsElement = document.getElementById("cartItems");
const cartMessage = document.getElementById("cartMessage");
const checkoutPanel = document.getElementById("checkoutPanel");
const checkoutForm = document.getElementById("checkoutForm");
const checkoutError = document.getElementById("checkoutError");
const orderConfirmation = document.getElementById("orderConfirmation");
const placeOrderButton = document.getElementById("placeOrder");
const deliveryAddress = document.getElementById("deliveryAddress");
const addressLabel = document.getElementById("addressLabel");

function selectedPaymentMethod() {
    return checkoutForm.elements.paymentMethod.value;
}

function updatePaymentFields() {
    const pickup = selectedPaymentMethod() === "cash_pickup";
    deliveryAddress.required = !pickup;
    addressLabel.textContent = pickup ? "Pickup area (optional)" : "Delivery address / area";
    deliveryAddress.autocomplete = pickup ? "off" : "street-address";
}

async function renderCart() {
    cartMessage.textContent = "";
    checkoutPanel.hidden = true;
    try {
        const cart = window.cartStore.getItems();
        if (!cart.length) {
            cartMessage.textContent = "Your cart is empty.";
            cartItemsElement.innerHTML = '<a class="black-button" href="shop.html">EXPLORE THE SHOP →</a>';
            return;
        }

        const products = await getInventory();
        const productsById = new Map(products.map(product => [product.id, product]));
        const availableItems = cart.map(entry => productsById.get(entry.id)).filter(Boolean);
        const unavailableIds = cart.filter(entry => !productsById.has(entry.id)).map(entry => entry.id);
        const subtotal = availableItems.reduce((sum, item) => sum + Number(item.price), 0);

        cartItemsElement.innerHTML = [
            ...availableItems.map(item => `
                <article class="cart-item">
                    ${item.image ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}">` : '<div class="admin-no-image">No photo</div>'}
                    <div class="cart-item-info">
                        <strong>${escapeHtml(item.name)}</strong>
                        <span>${escapeHtml(item.category)} · ${formatPrice(item.price)}</span>
                    </div>
                    <button class="cancel-button" type="button" data-remove-cart="${escapeHtml(item.id)}">REMOVE</button>
                </article>
            `),
            ...unavailableIds.map(id => `
                <article class="cart-item unavailable-cart-item">
                    <div class="cart-item-info"><strong>This item is no longer available</strong><span>Remove it to continue.</span></div>
                    <button class="cancel-button" type="button" data-remove-cart="${escapeHtml(id)}">REMOVE</button>
                </article>
            `)
        ].join("");

        if (availableItems.length) {
            document.getElementById("cartSubtotal").textContent = formatPrice(subtotal);
            checkoutPanel.hidden = unavailableIds.length > 0;
            cartMessage.textContent = unavailableIds.length
                ? "Some items are no longer available. Remove them before placing your order."
                : `${availableItems.length} ${availableItems.length === 1 ? "item" : "items"} in your cart.`;
        } else {
            cartMessage.textContent = "Items in your cart are no longer available. Remove them to continue.";
        }
    } catch (error) {
        cartMessage.textContent = error.message;
        cartItemsElement.replaceChildren();
    }
}

cartItemsElement.addEventListener("click", event => {
    const button = event.target.closest("[data-remove-cart]");
    if (!button) return;
    try {
        window.cartStore.remove(button.dataset.removeCart);
    } catch (error) {
        cartMessage.textContent = error.message;
    }
});

window.addEventListener("cart:updated", renderCart);

checkoutForm.addEventListener("change", event => {
    if (event.target.name === "paymentMethod") updatePaymentFields();
});

checkoutForm.addEventListener("submit", async event => {
    event.preventDefault();
    placeOrderButton.disabled = true;
    checkoutError.hidden = true;
    try {
        const cart = window.cartStore.getItems();
        const order = await apiRequest("/api/orders", {
            method: "POST",
            body: JSON.stringify({
                customer: {
                    name: document.getElementById("customerName").value.trim(),
                    phone: document.getElementById("customerPhone").value.trim(),
                    address: deliveryAddress.value.trim(),
                    notes: document.getElementById("orderNote").value.trim()
                },
                items: cart.map(item => ({ id: item.id })),
                paymentMethod: selectedPaymentMethod()
            })
        });
        window.cartStore.clear();
        checkoutPanel.hidden = true;
        cartItemsElement.replaceChildren();
        cartMessage.textContent = "";
        orderConfirmation.hidden = false;
        const paymentLabels = {
            mpesa: "M-Pesa (instructions will follow after confirmation)",
            cash_pickup: "Cash at pickup",
            pay_on_delivery: "Pay on delivery"
        };
        const paymentMethod = paymentLabels[order.paymentMethod] || "To be confirmed";
        const whatsappMessage = encodeURIComponent(
            `Hi Joy Thrift, I placed order ${order.reference} and selected ${paymentMethod}. Please confirm the delivery or pickup details.`
        );
        orderConfirmation.innerHTML = `
            <h2>Order received</h2>
            <p>Your order <strong>${escapeHtml(order.reference)}</strong> is pending confirmation. Selected payment: <strong>${escapeHtml(paymentMethod)}</strong>.</p>
            <p>${order.paymentMethod === "mpesa"
                ? "We’ll send M-Pesa payment instructions after confirming your order and delivery details."
                : order.paymentMethod === "cash_pickup"
                    ? "We’ll contact you to arrange pickup and payment."
                    : "We’ll confirm your delivery details and fee before you pay on delivery."}</p>
            <p>Items total: <strong>${formatPrice(order.subtotal)}</strong></p>
            <a class="cart-button whatsapp-confirm" href="https://wa.me/254790152302?text=${whatsappMessage}" target="_blank" rel="noopener">CONFIRM DELIVERY ON WHATSAPP</a>
            <a class="continue-shopping" href="shop.html">CONTINUE SHOPPING</a>
        `;
    } catch (error) {
        checkoutError.textContent = error.message;
        checkoutError.hidden = false;
    } finally {
        placeOrderButton.disabled = false;
    }
});

updatePaymentFields();
renderCart();
