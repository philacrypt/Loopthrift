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
