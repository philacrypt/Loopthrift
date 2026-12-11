const MALINDI_MAP_START = [-3.2192, 40.1169];

function createStoreMap(containerId, settings, editable, onLocationChange) {
    const container = document.getElementById(containerId);
    if (!container || !window.L) throw new Error("The shop map could not be loaded.");

    const location = settings.storeLocation;
    const initialCenter = location
        ? [location.latitude, location.longitude]
        : MALINDI_MAP_START;
    const map = L.map(container).setView(initialCenter, location ? 15 : 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);

    let marker = null;
    let radiusCircle = null;
    let radius = Number(settings.freeDeliveryRadiusKm) || 5;

    function setLocation(latitude, longitude, drawRadius = true) {
        const point = [latitude, longitude];
        if (!marker) marker = L.marker(point).addTo(map);
        else marker.setLatLng(point);
        if (radiusCircle) map.removeLayer(radiusCircle);
        if (drawRadius) {
            radiusCircle = L.circle(point, {
                radius: radius * 1000,
                color: "#6d754d",
                fillColor: "#6d754d",
                fillOpacity: 0.12
            }).addTo(map);
        }
        map.setView(point, Math.max(map.getZoom(), 14));
    }

    if (location) setLocation(location.latitude, location.longitude);
    if (editable) {
        map.on("click", event => {
            setLocation(event.latlng.lat, event.latlng.lng);
            onLocationChange({ latitude: event.latlng.lat, longitude: event.latlng.lng });
        });
    } else {
        map.scrollWheelZoom.disable();
    }

    window.setTimeout(() => map.invalidateSize(), 100);
    return {
        setLocation,
        setRadius(value) {
            radius = Number(value) || 5;
            if (marker) {
                const point = marker.getLatLng();
                setLocation(point.lat, point.lng);
            }
        },
        invalidateSize() {
            map.invalidateSize();
        }
    };
}

async function loadPublicStoreMap() {
    const mapElement = document.getElementById("publicStoreMap");
    const message = document.getElementById("publicStoreMapMessage");
    if (!mapElement || !message) return;
    try {
        const response = await fetch("/api/store-settings", { credentials: "same-origin" });
        const settings = await response.json();
        if (!response.ok) throw new Error(settings.error || "Could not load the shop location.");
        if (!settings.storeLocation) {
            mapElement.hidden = true;
            message.textContent = "The shop’s exact map location is being set up. Please contact us for directions.";
            return;
        }
        createStoreMap("publicStoreMap", settings, false);
        message.textContent = `Free delivery within ${settings.freeDeliveryRadiusKm} km of the shop.`;
    } catch (error) {
        mapElement.hidden = true;
        message.textContent = error.message;
    }
}

loadPublicStoreMap();
