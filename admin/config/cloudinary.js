const cloudinary = require("cloudinary").v2;

cloudinary.config({
    cloud_name: "PHYNEX-PRODUCTION",
    api_key: "771447172969484",
    api_secret: "J5Rbu2bw_kS_Cu5o6wJX-2PNvng"
});

module.exports = cloudinary;