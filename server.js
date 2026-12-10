const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");

const scrypt = promisify(crypto.scrypt);
const ROOT = __dirname;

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

const DEFAULT_DATA_DIR = path.join(ROOT, "data");
const DEFAULT_UPLOAD_DIR = path.join(ROOT, "assets", "uploads");
const DATA_DIR = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
const UPLOAD_DIR = path.resolve(
    process.env.UPLOAD_DIR ||
    (process.env.DATA_DIR ? path.join(DATA_DIR, "uploads") : DEFAULT_UPLOAD_DIR)
);
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const SESSION_COOKIE = "loopthrift_admin";
const SESSION_LIFETIME = 12 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const ALLOWED_CATEGORIES = new Set(["Tops", "Dresses", "Jeans", "Shoes", "Bags", "Jackets"]);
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

function reservedProductIds(orders) {
    return new Set(
        orders
            .filter(order => order.status !== "cancelled")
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

function saveImage(dataUrl) {
    if (!dataUrl) return "";
    const image = imageType(dataUrl);
    if (!image) throw Object.assign(new Error("Choose a JPG, PNG or WebP image up to 3 MB."), { status: 400 });
    const name = `${crypto.randomUUID()}.${image.extension}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), image.buffer, { flag: "wx" });
    return `/assets/uploads/${name}`;
}

function validateProduct(input, existing) {
    const name = String(input.name || "").trim();
    const category = String(input.category || "");
    const price = Number(input.price);
    const size = String(input.size || "").trim();
    if (!name || name.length > 120) throw Object.assign(new Error("Item name is required and must be 120 characters or less."), { status: 400 });
    if (!ALLOWED_CATEGORIES.has(category)) throw Object.assign(new Error("Choose a valid clothing category."), { status: 400 });
    if (!Number.isFinite(price) || price < 0 || price > 100000000) throw Object.assign(new Error("Enter a valid price."), { status: 400 });
    if (size.length > 120) throw Object.assign(new Error("Size and condition must be 120 characters or less."), { status: 400 });
    return {
        name,
        category,
        price,
        size,
        available: input.available !== false,
        image: input.image ? saveImage(input.image) : (existing ? existing.image : "")
    };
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
    const filePath = path.resolve(
        fileRoot,
        isUpload ? requested.slice(uploadPrefix.length) : `.${requested}`
    );
    const relative = path.relative(fileRoot, filePath);
    if (relative.startsWith("..") || path.isAbsolute(relative) ||
        (!isUpload && (
            relative === "server.js" || relative === "package.json" ||
            relative.startsWith(`data${path.sep}`)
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
        const reserved = reservedProductIds(readOrders());
        return sendJson(res, 200, readProducts().filter(item => item.available && !reserved.has(item.id)));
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
        if (!name || name.length > 100) {
            return sendJson(res, 400, { error: "Enter your name (up to 100 characters)." });
        }
        if (!/^[+0-9()\-\s]{7,24}$/.test(phone) || phone.replace(/\D/g, "").length < 7) {
            return sendJson(res, 400, { error: "Enter a valid phone number." });
        }
        if (!address || address.length > 500) {
            return sendJson(res, 400, { error: "Enter a delivery address (up to 500 characters)." });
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
        const reserved = reservedProductIds(readOrders());
        const selectedProducts = itemIds.map(id => products.find(product => product.id === id));
        if (selectedProducts.some(product => !product || !product.available || reserved.has(product.id))) {
            return sendJson(res, 409, { error: "One or more items are no longer available. Refresh your cart and try again." });
        }

        const order = {
            id: crypto.randomUUID(),
            reference: crypto.randomBytes(4).toString("hex").toUpperCase(),
            createdAt: new Date().toISOString(),
            status: "pending",
            customer: { name, phone, address, notes },
            items: selectedProducts.map(product => ({
                id: product.id,
                name: product.name,
                price: product.price
            })),
            subtotal: selectedProducts.reduce((sum, product) => sum + product.price, 0)
        };
        const orders = readOrders();
        orders.unshift(order);
        writeOrders(orders);
        return sendJson(res, 201, {
            reference: order.reference,
            status: order.status,
            subtotal: order.subtotal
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
        if (token) sessions.delete(token);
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
        const orderMatch = pathname.match(/^\/api\/admin\/orders\/([a-f0-9-]+)$/i);
        if (req.method === "PATCH" && orderMatch) {
            const orders = readOrders();
            const order = orders.find(item => item.id === orderMatch[1]);
            if (!order) return sendJson(res, 404, { error: "Order not found." });
            const body = await readJson(req, 16 * 1024);
            if (!body || typeof body !== "object" || Array.isArray(body)) {
                return sendJson(res, 400, { error: "Invalid order status request." });
            }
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
            writeOrders(orders);
            return sendJson(res, 200, order);
        }
        if (req.method === "POST" && pathname === "/api/admin/products") {
            const body = await readJson(req);
            const product = { id: crypto.randomUUID(), ...validateProduct(body) };
            const products = readProducts();
            products.unshift(product);
            writeProducts(products);
            return sendJson(res, 201, product);
        }
        const match = pathname.match(/^\/api\/admin\/products\/([a-f0-9-]+)$/i);
        if (match) {
            const products = readProducts();
            const index = products.findIndex(item => item.id === match[1]);
            if (index < 0) return sendJson(res, 404, { error: "Item not found." });
            if (req.method === "PUT") {
                const body = await readJson(req);
                products[index] = {
                    id: products[index].id,
                    ...validateProduct(body, products[index])
                };
                writeProducts(products);
                return sendJson(res, 200, products[index]);
            }
            if (req.method === "DELETE") {
                const [removed] = products.splice(index, 1);
                writeProducts(products);
                if (removed.image && removed.image.startsWith("/assets/uploads/")) {
                    fs.rmSync(path.join(UPLOAD_DIR, path.basename(removed.image)), { force: true });
                }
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

server.listen(Number(process.env.PORT) || 4173, "0.0.0.0", () => {
    console.log(`JOY THRIFT server listening on port ${Number(process.env.PORT) || 4173}`);
});
