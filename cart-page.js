const cartItemsElement = document.getElementById("cartItems");
const cartMessage = document.getElementById("cartMessage");
const checkoutPanel = document.getElementById("checkoutPanel");
const checkoutForm = document.getElementById("checkoutForm");
const checkoutError = document.getElementById("checkoutError");
const orderConfirmation = document.getElementById("orderConfirmation");
const placeOrderButton = document.getElementById("placeOrder");
const deliveryAddress = document.getElementById("deliveryAddress");
const addressLabel = document.getElementById("addressLabel");
const useDeliveryLocationButton = document.getElementById("useDeliveryLocation");
const deliveryLocationStatus = document.getElementById("deliveryLocationStatus");
let deliveryCoordinates = null;

function selectedPaymentMethod() {
    return checkoutForm.elements.paymentMethod.value;
}

function updatePaymentFields() {
    const pickup = selectedPaymentMethod() === "cash_pickup";
    deliveryAddress.required = !pickup;
    addressLabel.textContent = pickup ? "Pickup area (optional)" : "Delivery address / area";
    deliveryAddress.autocomplete = pickup ? "off" : "street-address";
    useDeliveryLocationButton.hidden = pickup;
    if (pickup) {
        deliveryCoordinates = null;
        deliveryLocationStatus.textContent = "Pickup orders do not need a delivery location.";
    } else if (!deliveryCoordinates) {
        deliveryLocationStatus.textContent = "Location is optional; the admin can confirm the delivery fee.";
    }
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
        const subtotal = availableItems.reduce((sum, item) => sum + getProductPrice(item), 0);

        cartItemsElement.innerHTML = [
            ...availableItems.map(item => `
                <article class="cart-item">
                    ${item.image ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}">` : '<div class="admin-no-image">No photo</div>'}
                    <div class="cart-item-info">
                        <strong>${escapeHtml(item.name)}</strong>
                        <span>${escapeHtml(item.category)} · ${formatProductPrice(item)}</span>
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

useDeliveryLocationButton.addEventListener("click", () => {
    if (!navigator.geolocation) {
        deliveryLocationStatus.textContent = "This browser does not support location. The admin can still quote delivery from your address.";
        return;
    }
    useDeliveryLocationButton.disabled = true;
    deliveryLocationStatus.textContent = "Finding your delivery location…";
    navigator.geolocation.getCurrentPosition(
        position => {
            deliveryCoordinates = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude
            };
            deliveryLocationStatus.textContent = "Delivery location selected. It will only be shared with the shop to calculate delivery.";
            useDeliveryLocationButton.disabled = false;
        },
        () => {
            deliveryLocationStatus.textContent = "Could not access location. Allow location access or enter your address; the admin can quote delivery.";
            useDeliveryLocationButton.disabled = false;
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
});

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
                    notes: document.getElementById("orderNote").value.trim(),
                    ...(deliveryCoordinates || {})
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
        const deliveryMessage = order.paymentMethod === "cash_pickup"
            ? "Pickup selected; no delivery fee."
            : order.deliveryFeeStatus === "free"
                ? "Your delivery is within the free delivery area."
                : "The admin will confirm your delivery fee before dispatch.";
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
            <p>${escapeHtml(deliveryMessage)}${order.deliveryFee !== null ? ` Delivery fee: <strong>${formatPrice(order.deliveryFee)}</strong>.` : ""}</p>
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
