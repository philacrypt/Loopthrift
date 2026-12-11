const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");

const scrypt = promisify(crypto.scrypt);
const ROOT = __dirname;
const STATIC_ASSETS = new Map([
    ["/vendor/leaflet.js", path.join(ROOT, "node_modules", "leaflet", "dist", "leaflet.js")],
    ["/vendor/leaflet.css", path.join(ROOT, "node_modules", "leaflet", "dist", "leaflet.css")],
    ["/vendor/images/marker-icon.png", path.join(ROOT, "node_modules", "leaflet", "dist", "images", "marker-icon.png")],
    ["/vendor/images/marker-icon-2x.png", path.join(ROOT, "node_modules", "leaflet", "dist", "images", "marker-icon-2x.png")],
    ["/vendor/images/marker-shadow.png", path.join(ROOT, "node_modules", "leaflet", "dist", "images", "marker-shadow.png")]
]);

function loadEnvFile() {
    const envPath = path.join(ROOT, ".env");
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
        if (match && !Object.prototype.hasOwnProperty.call(process.env, match[1])) {
            process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
        }
    }
}

loadEnvFile();

const cloudinary = require("./admin/config/cloudinary");
const cloudinaryEnvironmentKeys = [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET"
];
const cloudinaryConfigured = cloudinaryEnvironmentKeys.every(key => Boolean(process.env[key]));
const cloudinaryPartiallyConfigured = cloudinaryEnvironmentKeys.some(key => Boolean(process.env[key]));
if (cloudinaryPartiallyConfigured && !cloudinaryConfigured) {
    console.error("Cloudinary uploads are disabled: configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET together.");
}

const DEFAULT_DATA_DIR = path.join(ROOT, "data");
const DEFAULT_UPLOAD_DIR = path.join(ROOT, "assets", "uploads");
const DATA_DIR = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
const UPLOAD_DIR = path.resolve(
    process.env.UPLOAD_DIR ||
    (process.env.DATA_DIR ? path.join(DATA_DIR, "uploads") : DEFAULT_UPLOAD_DIR)
);
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const REVIEWS_FILE = path.join(DATA_DIR, "reviews.json");
const ACTIVITY_FILE = path.join(DATA_DIR, "activity.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const SESSION_COOKIE = "loopthrift_admin";
const SESSION_LIFETIME = 12 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const ALLOWED_CATEGORIES = new Set(["Tops", "Dresses", "Jeans", "Shoes", "Bags", "Jackets"]);
const ALLOWED_PAYMENT_METHODS = new Set(["mpesa", "cash_pickup", "pay_on_delivery"]);
const MIME_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp"
};
const sessions = new Map();
const loginAttempts = new Map();

if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) {
    console.error("Set ADMIN_PASSWORD to a unique password of at least 12 characters in the environment (Render Environment settings or local .env).");
    process.exit(1);
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
    console.error("Set SESSION_SECRET to a random secret of at least 32 characters in the environment (Render Environment settings or local .env).");
    process.exit(1);
}

const expectedPasswordHash = crypto.scryptSync(
    process.env.ADMIN_PASSWORD,
    process.env.SESSION_SECRET,
    64
);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function initializeJsonFile(filePath, bundledFilePath) {
    if (fs.existsSync(filePath)) return;
    if (path.resolve(filePath) !== path.resolve(bundledFilePath) && fs.existsSync(bundledFilePath)) {
        fs.copyFileSync(bundledFilePath, filePath);
        return;
    }
    fs.writeFileSync(filePath, "[]\n", { flag: "wx" });
}

function copyMissingUploads(sourceDir, destinationDir) {
    if (path.resolve(sourceDir) === path.resolve(destinationDir) || !fs.existsSync(sourceDir)) return;
    for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const destination = path.join(destinationDir, entry.name);
        if (!fs.existsSync(destination)) {
            fs.copyFileSync(path.join(sourceDir, entry.name), destination);
        }
    }
}

initializeJsonFile(PRODUCTS_FILE, path.join(DEFAULT_DATA_DIR, "products.json"));
initializeJsonFile(ORDERS_FILE, path.join(DEFAULT_DATA_DIR, "orders.json"));
initializeJsonFile(REVIEWS_FILE, path.join(DEFAULT_DATA_DIR, "reviews.json"));
initializeJsonFile(ACTIVITY_FILE, path.join(DEFAULT_DATA_DIR, "activity.json"));
initializeJsonFile(SETTINGS_FILE, path.join(DEFAULT_DATA_DIR, "settings.json"));
copyMissingUploads(DEFAULT_UPLOAD_DIR, UPLOAD_DIR);

function sendJson(res, status, data, headers = {}) {
    res.writeHead(status, {
        "Cache-Control": "no-store",
        "Content-Type": "application/json; charset=utf-8",
        ...headers
    });
    res.end(JSON.stringify(data));
}

function readJson(req, limit = 5 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        let body = "";
        req.setEncoding("utf8");
        req.on("data", chunk => {
            body += chunk;
            if (Buffer.byteLength(body) > limit) {
                reject(Object.assign(new Error("Request too large."), { status: 413 }));
                req.destroy();
            }
        });
        req.on("end", () => {
            try {
                resolve(JSON.parse(body || "{}"));
            } catch {
                reject(Object.assign(new Error("Invalid JSON request."), { status: 400 }));
            }
        });
        req.on("error", reject);
    });
}

function readProducts() {
    return JSON.parse(fs.readFileSync(PRODUCTS_FILE, "utf8"));
}

function writeProducts(products) {
    const temporaryFile = `${PRODUCTS_FILE}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(products, null, 2));
    fs.renameSync(temporaryFile, PRODUCTS_FILE);
}

function readOrders() {
    return JSON.parse(fs.readFileSync(ORDERS_FILE, "utf8"));
}

function writeOrders(orders) {
    const temporaryFile = `${ORDERS_FILE}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(orders, null, 2));
    fs.renameSync(temporaryFile, ORDERS_FILE);
}

function readJsonFile(filePath) {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJsonFile(filePath, value) {
    const temporaryFile = `${filePath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(value, null, 2));
    fs.renameSync(temporaryFile, filePath);
}

function readReviews() {
    return readJsonFile(REVIEWS_FILE);
}

function writeReviews(reviews) {
    writeJsonFile(REVIEWS_FILE, reviews);
}

function readActivity() {
    return readJsonFile(ACTIVITY_FILE);
}

function writeActivity(activity) {
    writeJsonFile(ACTIVITY_FILE, activity);
}

function readSettings() {
    const settings = readJsonFile(SETTINGS_FILE);
    return {
        storeLocation: settings.storeLocation &&
            Number.isFinite(settings.storeLocation.latitude) &&
            Number.isFinite(settings.storeLocation.longitude)
            ? settings.storeLocation
            : null,
        freeDeliveryRadiusKm: Number.isFinite(settings.freeDeliveryRadiusKm)
            ? settings.freeDeliveryRadiusKm
            : 5
    };
}

function recordActivity(type, message, metadata = {}) {
    const activity = readActivity();
    activity.unshift({
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        type,
        message,
        metadata
    });
    writeActivity(activity);
}

function productPrice(product) {
    const hasOffer = product.offerPrice !== null &&
        product.offerPrice !== undefined &&
        product.offerPrice !== "";
    const offerPrice = hasOffer ? Number(product.offerPrice) : NaN;
    return Number.isFinite(offerPrice) && offerPrice >= 0 && offerPrice < Number(product.price)
        ? offerPrice
        : Number(product.price);
}

function coordinate(value, minimum, maximum) {
    if (value === undefined || value === null || value === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : null;
}

function distanceInKilometres(first, second) {
    const radians = degrees => degrees * Math.PI / 180;
    const latitudeDelta = radians(second.latitude - first.latitude);
    const longitudeDelta = radians(second.longitude - first.longitude);
    const arc = Math.min(1, Math.sin(latitudeDelta / 2) ** 2 +
        Math.cos(radians(first.latitude)) * Math.cos(radians(second.latitude)) *
        Math.sin(longitudeDelta / 2) ** 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

function reservedProductIds(orders) {
    return new Set(
        orders
            .filter(order => order.status === "pending" || order.status === "confirmed")
            .flatMap(order => order.items.map(item => item.id))
    );
}

function parseCookies(header = "") {
    return Object.fromEntries(header.split(";").map(part => {
        const separator = part.indexOf("=");
        return separator < 0
            ? [part.trim(), ""]
            : [part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())];
    }));
}

function currentSession(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const expiresAt = token && sessions.get(token);
    if (!expiresAt || expiresAt <= Date.now()) {
        if (token) sessions.delete(token);
        return null;
    }
    return token;
}

function checkSameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return false;
    try {
        return new URL(origin).host === req.headers.host;
    } catch {
        return false;
    }
}

function checkLoginLimit(req) {
    const now = Date.now();
    const key = req.socket.remoteAddress || "unknown";
    const entry = loginAttempts.get(key);
    if (!entry || entry.resetAt <= now) {
        loginAttempts.set(key, { count: 0, resetAt: now + 15 * 60 * 1000 });
        return true;
    }
    return entry.count < 8;
}

function recordLoginFailure(req) {
    const key = req.socket.remoteAddress || "unknown";
    const entry = loginAttempts.get(key) || { count: 0, resetAt: Date.now() + 15 * 60 * 1000 };
    entry.count += 1;
    loginAttempts.set(key, entry);
}

function imageType(dataUrl) {
    const match = typeof dataUrl === "string" &&
        dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return null;
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) return null;
    return { extension: match[1] === "jpeg" ? "jpg" : match[1], buffer };
}

function cloudinaryUnavailableError() {
    return Object.assign(
        new Error("Cloudinary image storage is not configured. Set all three Cloudinary environment variables."),
        { status: 503 }
    );
}

function uploadImageBuffer(buffer, options = {}) {
    if (!cloudinaryConfigured) throw cloudinaryUnavailableError();
    return new Promise((resolve, reject) => {
        let settled = false;
        const fail = error => {
            if (settled) return;
            settled = true;
            console.error("Cloudinary image upload failed:", error && error.message ? error.message : "Unknown upload error.");
            reject(Object.assign(new Error("Image upload to Cloudinary failed. Check the service configuration and try again."), { status: 502 }));
        };
        const stream = cloudinary.uploader.upload_stream({
            folder: "products",
            resource_type: "image",
            unique_filename: true,
            overwrite: false,
            ...options
        }, (error, result) => {
            if (error) {
                fail(error);
                return;
            }
            if (!result || !result.secure_url || !result.public_id) {
                fail(new Error("Cloudinary returned incomplete image metadata."));
                return;
            }
            if (settled) return;
            settled = true;
            resolve({ image: result.secure_url, imagePublicId: result.public_id });
        });
        stream.on("error", fail);
        stream.end(buffer);
    });
}

async function uploadProductImage(dataUrl) {
    const image = imageType(dataUrl);
    if (!image) throw Object.assign(new Error("Choose a JPG, PNG or WebP image up to 3 MB."), { status: 400 });
    return uploadImageBuffer(image.buffer);
}

async function validateProduct(input, existing) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw Object.assign(new Error("Invalid product details."), { status: 400 });
    }
    const name = String(input.name || "").trim();
    const category = String(input.category || "");
    const price = Number(input.price);
    const size = String(input.size || "").trim();
    const hasOfferPrice = input.offerPrice !== undefined && input.offerPrice !== null && input.offerPrice !== "";
    const offerPrice = hasOfferPrice ? Number(input.offerPrice) : null;
    if (!name || name.length > 120) throw Object.assign(new Error("Item name is required and must be 120 characters or less."), { status: 400 });
    if (!ALLOWED_CATEGORIES.has(category)) throw Object.assign(new Error("Choose a valid clothing category."), { status: 400 });
    if (!Number.isFinite(price) || price < 0 || price > 100000000) throw Object.assign(new Error("Enter a valid price."), { status: 400 });
    if (hasOfferPrice && (!Number.isFinite(offerPrice) || offerPrice < 0 || offerPrice >= price)) {
        throw Object.assign(new Error("An offer price must be a valid amount below the regular price."), { status: 400 });
    }
    if (size.length > 120) throw Object.assign(new Error("Size and condition must be 120 characters or less."), { status: 400 });
    const savedImage = input.image
        ? await uploadProductImage(input.image)
        : {
            image: existing && existing.image ? existing.image : "",
            imagePublicId: existing && existing.imagePublicId ? existing.imagePublicId : ""
        };
    return {
        name,
        category,
        price,
        offerPrice,
        size,
        available: input.available !== false,
        ...savedImage
    };
}

async function deleteCloudinaryImage(publicId) {
    if (!publicId) return;
    if (!cloudinaryConfigured) throw cloudinaryUnavailableError();
    let result;
    try {
        result = await cloudinary.uploader.destroy(publicId, {
            resource_type: "image",
            invalidate: true
        });
    } catch (error) {
        console.error("Cloudinary image deletion failed:", error && error.message ? error.message : "Unknown deletion error.");
        throw Object.assign(new Error("Could not remove the image from Cloudinary. Try again."), { status: 502 });
    }
    if (!result || (result.result !== "ok" && result.result !== "not found")) {
        throw Object.assign(new Error("Cloudinary did not confirm image deletion."), { status: 502 });
    }
}

function getLegacyUploadPath(imageUrl) {
    const prefix = "/assets/uploads/";
    if (typeof imageUrl !== "string" || !imageUrl.startsWith(prefix)) return null;
    let filename;
    try {
        filename = decodeURIComponent(imageUrl.slice(prefix.length));
    } catch {
        return null;
    }
    if (!filename || path.basename(filename) !== filename || filename.includes("\0") || filename.includes("\\")) return null;
    return path.join(UPLOAD_DIR, filename);
}

function removeLegacyUploadFiles(imageUrl) {
    const imagePath = getLegacyUploadPath(imageUrl);
    if (!imagePath) return;
    const filename = path.basename(imagePath);
    for (const directory of new Set([UPLOAD_DIR, DEFAULT_UPLOAD_DIR])) {
        fs.rmSync(path.join(directory, filename), { force: true });
    }
}

async function migrateLegacyProductImages() {
    const products = readProducts();
    const legacyProducts = products.filter(item =>
        typeof item.image === "string" &&
        item.image.startsWith("/assets/uploads/") &&
        !item.imagePublicId
    );
    if (!legacyProducts.length) return;
    if (!cloudinaryConfigured) {
        console.error(`Cloudinary credentials are required to migrate ${legacyProducts.length} existing product image(s); local files are being retained.`);
        return;
    }

    for (const product of legacyProducts) {
        const imagePath = getLegacyUploadPath(product.image);
        if (!imagePath || !fs.existsSync(imagePath)) {
            console.error(`Could not find the existing image for product ${product.id}; its record was retained.`);
            continue;
        }
        const imageBuffer = fs.readFileSync(imagePath);
        if (!imageBuffer.length || imageBuffer.length > MAX_IMAGE_BYTES) {
            console.error(`The existing image for product ${product.id} exceeds the supported size; its record was retained.`);
            continue;
        }
        const stableId = crypto.createHash("sha256").update(String(product.id)).digest("hex");
        const uploaded = await uploadImageBuffer(imageBuffer, {
            public_id: `legacy-${stableId}`,
            unique_filename: false,
            overwrite: true
        });
        const legacyImage = product.image;
        product.image = uploaded.image;
        product.imagePublicId = uploaded.imagePublicId;
        writeProducts(products);
        try {
            removeLegacyUploadFiles(legacyImage);
        } catch (error) {
            console.error(`Could not remove migrated local image for product ${product.id}:`, error.message);
        }
    }
}

function serveStatic(req, res, pathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        res.writeHead(400).end("Bad request");
        return;
    }
    if (decoded.includes("\0") || decoded.split("/").some(part => part.startsWith("."))) {
        res.writeHead(404).end("Not found");
        return;
    }
    let requested = decoded === "/" ? "/index.html" : decoded;
    if (requested === "/admin") {
        res.writeHead(301, { Location: "/admin/" }).end();
        return;
    }
    if (requested === "/admin/") requested += "admin.html";
    const uploadPrefix = "/assets/uploads/";
    const isUpload = requested.startsWith(uploadPrefix);
    const fileRoot = isUpload ? UPLOAD_DIR : ROOT;
    const aliasPath = STATIC_ASSETS.get(decoded);
    const filePath = aliasPath || path.resolve(
        fileRoot,
        isUpload ? requested.slice(uploadPrefix.length) : `.${requested}`
    );
    const relative = path.relative(fileRoot, filePath);
    if (relative.startsWith("..") || path.isAbsolute(relative) ||
        (!isUpload && (
            relative === "server.js" || relative === "package.json" ||
            relative.startsWith(`data${path.sep}`) ||
            (relative.startsWith(`node_modules${path.sep}`) && !aliasPath)
        ))) {
        res.writeHead(404).end("Not found");
        return;
    }
    fs.stat(filePath, (error, stat) => {
        if (error || !stat.isFile()) {
            res.writeHead(404).end("Not found");
            return;
        }
        const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()];
        if (!contentType) {
            res.writeHead(404).end("Not found");
            return;
        }
        const extension = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
            "Cache-Control": [".jpg", ".jpeg", ".png", ".svg", ".webp"].includes(extension)
                ? "public, max-age=3600"
                : "no-cache",
            "Content-Length": stat.size,
            "Content-Type": contentType
        });
        if (req.method === "HEAD") res.end();
        else fs.createReadStream(filePath).pipe(res);
    });
}

async function handleApi(req, res, url) {
    const pathname = url.pathname;
    if (req.method === "GET" && pathname === "/api/products") {
        return sendJson(res, 200, readProducts().filter(item =>
            item.available !== false && item.status !== "sold"
        ));
    }
    if (req.method === "GET" && pathname === "/api/store-settings") {
        return sendJson(res, 200, readSettings());
    }
    if (req.method === "GET" && pathname === "/api/reviews") {
        const productsById = new Map(readProducts().map(product => [product.id, product]));
        const reviews = readReviews().map(review => ({
            id: review.id,
            name: String(review.customerName).trim().split(/\s+/)[0],
            rating: review.rating,
            message: review.message,
            productName: review.productId ? (productsById.get(review.productId)?.name || "Past purchase") : "",
            createdAt: review.createdAt
        }));
        return sendJson(res, 200, reviews);
    }
    if (req.method === "POST" && pathname === "/api/reviews") {
        if (!checkSameOrigin(req)) return sendJson(res, 403, { error: "Request origin rejected." });
        const body = await readJson(req, 16 * 1024);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            return sendJson(res, 400, { error: "Invalid review." });
        }
        const name = typeof body.name === "string" ? body.name.trim() : "";
        const message = typeof body.message === "string" ? body.message.trim() : "";
        const rating = Number(body.rating);
        const productId = body.productId ? String(body.productId) : "";
        if (!name || name.length > 80) {
            return sendJson(res, 400, { error: "Enter your name (up to 80 characters)." });
        }
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
            return sendJson(res, 400, { error: "Choose a rating from 1 to 5 stars." });
        }
        if (message.length < 3 || message.length > 1000) {
            return sendJson(res, 400, { error: "Your review must be between 3 and 1,000 characters." });
        }
        const products = readProducts();
        if (productId && !products.some(product => product.id === productId)) {
            return sendJson(res, 400, { error: "Choose a valid product for your review." });
        }
        const review = {
            id: crypto.randomUUID(),
            customerName: name,
            rating,
            message,
            productId: productId || "",
            createdAt: new Date().toISOString()
        };
        const reviews = readReviews();
        reviews.unshift(review);
        writeReviews(reviews);
        recordActivity("review_received", `A ${rating}-star review was received.`);
        return sendJson(res, 201, { submitted: true });
    }
    if (req.method === "POST" && pathname === "/api/orders") {
        if (!checkSameOrigin(req)) return sendJson(res, 403, { error: "Request origin rejected." });
        const body = await readJson(req, 64 * 1024);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            return sendJson(res, 400, { error: "Invalid order request." });
        }
        const customer = body.customer && typeof body.customer === "object" ? body.customer : {};
        const name = typeof customer.name === "string" ? customer.name.trim() : "";
        const phone = typeof customer.phone === "string" ? customer.phone.trim() : "";
        const address = typeof customer.address === "string" ? customer.address.trim() : "";
        const notes = typeof customer.notes === "string" ? customer.notes.trim() : "";
        const paymentMethod = body.paymentMethod;
        const latitude = coordinate(customer.latitude, -90, 90);
        const longitude = coordinate(customer.longitude, -180, 180);
        if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) {
            return sendJson(res, 400, { error: "Choose M-Pesa, cash at pickup or pay on delivery." });
        }
        if (!name || name.length > 100) {
            return sendJson(res, 400, { error: "Enter your name (up to 100 characters)." });
        }
        if (!/^[+0-9()\-\s]{7,24}$/.test(phone) || phone.replace(/\D/g, "").length < 7) {
            return sendJson(res, 400, { error: "Enter a valid phone number." });
        }
        if ((paymentMethod !== "cash_pickup" && !address) || address.length > 500) {
            return sendJson(res, 400, { error: "Enter a delivery address (up to 500 characters)." });
        }
        if ((customer.latitude !== undefined || customer.longitude !== undefined) &&
            (latitude === null || longitude === null)) {
            return sendJson(res, 400, { error: "The delivery location was invalid. Please try selecting it again." });
        }
        if (notes.length > 500) {
            return sendJson(res, 400, { error: "Order notes must be 500 characters or less." });
        }
        if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
            return sendJson(res, 400, { error: "Your order must contain between 1 and 20 items." });
        }
        const itemIds = body.items.map(item => item && item.id);
        if (itemIds.some(id => typeof id !== "string" || !id) || new Set(itemIds).size !== itemIds.length) {
            return sendJson(res, 400, { error: "Your cart contains an invalid or duplicate item." });
        }
        const products = readProducts();
        const selectedProducts = itemIds.map(id => products.find(product => product.id === id));
        if (selectedProducts.some(product =>
            !product || product.available === false || product.status === "sold"
        )) {
            return sendJson(res, 409, { error: "One or more items are no longer available. Refresh your cart and try again." });
        }
        const storeSettings = readSettings();
        const deliveryLocation = latitude !== null && longitude !== null ? { latitude, longitude } : null;
        const distanceKm = deliveryLocation && storeSettings.storeLocation
            ? distanceInKilometres(storeSettings.storeLocation, deliveryLocation)
            : null;
        const deliveryFee = paymentMethod === "cash_pickup" ||
            (distanceKm !== null && distanceKm <= storeSettings.freeDeliveryRadiusKm)
            ? 0
            : null;

        const order = {
            id: crypto.randomUUID(),
            reference: crypto.randomBytes(4).toString("hex").toUpperCase(),
            createdAt: new Date().toISOString(),
            status: "pending",
            paymentMethod,
            customer: { name, phone, address, notes },
            deliveryLocation,
            distanceKm: distanceKm === null ? null : Math.round(distanceKm * 10) / 10,
            deliveryFee,
            deliveryFeeStatus: deliveryFee === 0 ? "free" : "awaiting_quote",
            items: selectedProducts.map(product => ({
                id: product.id,
                name: product.name,
                price: productPrice(product),
                regularPrice: Number(product.price)
            })),
            subtotal: selectedProducts.reduce((sum, product) => sum + productPrice(product), 0)
        };
        const orders = readOrders();
        orders.unshift(order);
        writeOrders(orders);
        recordActivity("order_received", `Order ${order.reference} received from ${name}.`, {
            orderId: order.id,
            reference: order.reference
        });
        return sendJson(res, 201, {
            reference: order.reference,
            status: order.status,
            subtotal: order.subtotal,
            paymentMethod: order.paymentMethod,
            deliveryFee: order.deliveryFee,
            deliveryFeeStatus: order.deliveryFeeStatus,
            distanceKm: order.distanceKm
        });
    }
    if (req.method === "GET" && pathname === "/api/admin/session") {
        return sendJson(res, 200, { authenticated: Boolean(currentSession(req)) });
    }
    if (req.method === "POST" && pathname === "/api/admin/login") {
        if (!checkSameOrigin(req)) return sendJson(res, 403, { error: "Request origin rejected." });
        if (!checkLoginLimit(req)) return sendJson(res, 429, { error: "Too many login attempts. Try again later." });
        const body = await readJson(req, 16 * 1024);
        const password = typeof body.password === "string" ? body.password : "";
        const submittedHash = await scrypt(password, process.env.SESSION_SECRET, 64);
        if (!crypto.timingSafeEqual(expectedPasswordHash, submittedHash)) {
            recordLoginFailure(req);
            return sendJson(res, 401, { error: "Incorrect password." });
        }
        loginAttempts.delete(req.socket.remoteAddress || "unknown");
        recordActivity("admin_signed_in", "Admin signed in.");
        const token = crypto.randomBytes(32).toString("hex");
        sessions.set(token, Date.now() + SESSION_LIFETIME);
        const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
        return sendJson(res, 200, { authenticated: true }, {
            "Set-Cookie": `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_LIFETIME / 1000}${secure}`
        });
    }
    if (req.method === "POST" && pathname === "/api/admin/logout") {
        if (!checkSameOrigin(req)) return sendJson(res, 403, { error: "Request origin rejected." });
        const token = currentSession(req);
        if (token) {
            sessions.delete(token);
            recordActivity("admin_signed_out", "Admin signed out.");
        }
        return sendJson(res, 200, { authenticated: false }, {
            "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
        });
    }

    if (pathname.startsWith("/api/admin/")) {
        if (!currentSession(req)) return sendJson(res, 401, { error: "Sign in to manage inventory." });
        if (req.method !== "GET" && !checkSameOrigin(req)) {
            return sendJson(res, 403, { error: "Request origin rejected." });
        }
        if (req.method === "GET" && pathname === "/api/admin/products") {
            const reserved = reservedProductIds(readOrders());
            return sendJson(res, 200, readProducts().map(item => ({
                ...item,
                reserved: reserved.has(item.id)
            })));
        }
        if (req.method === "GET" && pathname === "/api/admin/orders") {
            return sendJson(res, 200, readOrders());
        }
        if (req.method === "GET" && pathname === "/api/admin/customers") {
            const customersByPhone = new Map();
            for (const order of readOrders()) {
                const key = order.customer.phone.replace(/\D/g, "");
                const customer = customersByPhone.get(key) || {
                    name: order.customer.name,
                    phone: order.customer.phone,
                    orderCount: 0,
                    firstOrderAt: order.createdAt,
                    lastOrderAt: order.createdAt,
                    orders: []
                };
                customer.orderCount += 1;
                customer.firstOrderAt = order.createdAt < customer.firstOrderAt
                    ? order.createdAt
                    : customer.firstOrderAt;
                customer.lastOrderAt = order.createdAt > customer.lastOrderAt
                    ? order.createdAt
                    : customer.lastOrderAt;
                customer.orders.push({
                    reference: order.reference,
                    status: order.status,
                    subtotal: order.subtotal,
                    createdAt: order.createdAt
                });
                customersByPhone.set(key, customer);
            }
            return sendJson(res, 200, [...customersByPhone.values()].sort((first, second) =>
                second.lastOrderAt.localeCompare(first.lastOrderAt)
            ));
        }
        if (req.method === "GET" && pathname === "/api/admin/activity") {
            return sendJson(res, 200, readActivity().slice(0, 300));
        }
        if (req.method === "GET" && pathname === "/api/admin/reviews") {
            return sendJson(res, 200, readReviews());
        }
        if (req.method === "GET" && pathname === "/api/admin/settings") {
            return sendJson(res, 200, readSettings());
        }
        if (req.method === "PUT" && pathname === "/api/admin/settings") {
            const body = await readJson(req, 16 * 1024);
            if (!body || typeof body !== "object" || Array.isArray(body)) {
                return sendJson(res, 400, { error: "Invalid shop settings." });
            }
            const freeDeliveryRadiusKm = Number(body.freeDeliveryRadiusKm);
            if (!Number.isFinite(freeDeliveryRadiusKm) ||
                freeDeliveryRadiusKm < 0.1 || freeDeliveryRadiusKm > 100) {
                return sendJson(res, 400, { error: "Free delivery radius must be between 0.1 and 100 km." });
            }
            let storeLocation = null;
            if (body.storeLocation !== null) {
                const latitude = coordinate(body.storeLocation && body.storeLocation.latitude, -90, 90);
                const longitude = coordinate(body.storeLocation && body.storeLocation.longitude, -180, 180);
                if (latitude === null || longitude === null) {
                    return sendJson(res, 400, { error: "Choose the shop location on the map before saving." });
                }
                storeLocation = { latitude, longitude };
            }
            const settings = { storeLocation, freeDeliveryRadiusKm };
            writeJsonFile(SETTINGS_FILE, settings);
            recordActivity("shop_settings_updated", "Shop location or delivery radius was updated.");
            return sendJson(res, 200, settings);
        }
        const reviewMatch = pathname.match(/^\/api\/admin\/reviews\/([a-f0-9-]+)$/i);
        if (req.method === "DELETE" && reviewMatch) {
            const reviews = readReviews();
            const index = reviews.findIndex(review => review.id === reviewMatch[1]);
            if (index < 0) return sendJson(res, 404, { error: "Review not found." });
            reviews.splice(index, 1);
            writeReviews(reviews);
            recordActivity("review_removed", "A customer review was removed.");
            return sendJson(res, 200, { deleted: true });
        }
        const orderMatch = pathname.match(/^\/api\/admin\/orders\/([a-f0-9-]+)$/i);
        if (req.method === "PATCH" && orderMatch) {
            const orders = readOrders();
            const order = orders.find(item => item.id === orderMatch[1]);
            if (!order) return sendJson(res, 404, { error: "Order not found." });
            const body = await readJson(req, 16 * 1024);
            if (!body || typeof body !== "object" || Array.isArray(body)) {
                return sendJson(res, 400, { error: "Invalid order status request." });
            }
            if (body.status !== undefined) {
                const allowedTransitions = {
                    pending: ["confirmed", "cancelled"],
                    confirmed: ["delivered", "cancelled"],
                    delivered: [],
                    cancelled: []
                };
                if (!allowedTransitions[order.status] || !allowedTransitions[order.status].includes(body.status)) {
                    return sendJson(res, 400, { error: "That order status change is not allowed." });
                }
                order.status = body.status;
            }
            if (body.deliveryFee !== undefined) {
                const deliveryFee = Number(body.deliveryFee);
                if (!Number.isFinite(deliveryFee) || deliveryFee < 0 || deliveryFee > 100000000) {
                    return sendJson(res, 400, { error: "Enter a valid delivery fee." });
                }
                if (order.paymentMethod === "cash_pickup" && deliveryFee !== 0) {
                    return sendJson(res, 400, { error: "Pickup orders cannot have a delivery fee." });
                }
                order.deliveryFee = deliveryFee;
                order.deliveryFeeStatus = deliveryFee === 0 ? "free" : "quoted";
            }
            if (body.status === undefined && body.deliveryFee === undefined) {
                return sendJson(res, 400, { error: "Choose an order status or enter a delivery fee." });
            }
            writeOrders(orders);
            recordActivity("order_updated", `Order ${order.reference} was updated.`, {
                orderId: order.id,
                reference: order.reference,
                status: order.status,
                deliveryFee: order.deliveryFee
            });
            return sendJson(res, 200, order);
        }
        if (req.method === "POST" && pathname === "/api/admin/products") {
            const body = await readJson(req);
            const validated = await validateProduct(body);
            const product = { id: crypto.randomUUID(), ...validated, status: "available" };
            const products = readProducts();
            products.unshift(product);
            writeProducts(products);
            recordActivity("product_added", `Product "${product.name}" was added.`, { productId: product.id });
            return sendJson(res, 201, product);
        }
        const match = pathname.match(/^\/api\/admin\/products\/([a-f0-9-]+)$/i);
        if (match) {
            const products = readProducts();
            const index = products.findIndex(item => item.id === match[1]);
            if (index < 0) return sendJson(res, 404, { error: "Item not found." });
            if (req.method === "PUT") {
                const body = await readJson(req);
                const previous = products[index];
                const validated = await validateProduct(body, previous);
                const updated = {
                    id: previous.id,
                    ...validated,
                    status: previous.status === "sold"
                        ? "sold"
                        : (validated.available ? "available" : "unavailable")
                };
                products[index] = updated;
                writeProducts(products);
                if (previous.imagePublicId && previous.imagePublicId !== updated.imagePublicId) {
                    try {
                        await deleteCloudinaryImage(previous.imagePublicId);
                    } catch (error) {
                        products[index] = previous;
                        writeProducts(products);
                        if (updated.imagePublicId) {
                            try {
                                await deleteCloudinaryImage(updated.imagePublicId);
                            } catch (cleanupError) {
                                console.error("Could not clean up the replacement Cloudinary image:", cleanupError.message);
                            }
                        }
                        throw error;
                    }
                } else if (previous.image !== updated.image) {
                    removeLegacyUploadFiles(previous.image);
                }
                recordActivity("product_updated", `Product "${updated.name}" was updated.`, { productId: updated.id });
                return sendJson(res, 200, updated);
            }
            if (req.method === "PATCH") {
                const body = await readJson(req, 16 * 1024);
                if (!body || !["available", "sold"].includes(body.status)) {
                    return sendJson(res, 400, { error: "Choose available or sold for this product." });
                }
                const product = products[index];
                product.status = body.status;
                product.available = body.status === "available";
                writeProducts(products);
                recordActivity(
                    body.status === "sold" ? "product_sold" : "product_relisted",
                    `Product "${product.name}" was marked ${body.status}.`,
                    { productId: product.id }
                );
                return sendJson(res, 200, product);
            }
            if (req.method === "DELETE") {
                const removed = products[index];
                products.splice(index, 1);
                writeProducts(products);
                try {
                    if (removed.imagePublicId) {
                        await deleteCloudinaryImage(removed.imagePublicId);
                    } else {
                        removeLegacyUploadFiles(removed.image);
                    }
                } catch (error) {
                    products.splice(index, 0, removed);
                    writeProducts(products);
                    throw error;
                }
                recordActivity("product_removed", `Product "${removed.name}" was removed.`, { productId: removed.id });
                return sendJson(res, 200, { deleted: true });
            }
        }
    }
    return sendJson(res, 404, { error: "API route not found." });
}

const server = http.createServer((req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
        handleApi(req, res, url).catch(error => {
            console.error(error);
            if (!res.headersSent) sendJson(res, error.status || 500, {
                error: error.status ? error.message : "Server error."
            });
        });
        return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { Allow: "GET, HEAD" }).end("Method not allowed");
        return;
    }
    serveStatic(req, res, url.pathname);
});

migrateLegacyProductImages().catch(error => {
    console.error("Could not migrate existing product images to Cloudinary; existing records and local files were retained:", error.message);
});

server.listen(Number(process.env.PORT) || 4173, "0.0.0.0", () => {
    console.log(`JOY THRIFT server listening on port ${Number(process.env.PORT) || 4173}`);
});
