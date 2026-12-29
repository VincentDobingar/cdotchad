import multer from "multer";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

// Créer dossier uploads/actualites s’il n’existe pas
const dir = fileURLToPath(new URL("../uploads/actualites/", import.meta.url));
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

// Configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, dir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const unique = Date.now() + "-" + Math.round(Math.random() * 1e4);
    cb(null, `actu-${unique}${ext}`);
  },
});

export const uploadImageActu = multer({
  storage,
  limits: { fileSize: 3 * 1024 * 1024 }, // 3 Mo max
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (allowed.includes(file.mimetype)) return cb(null, true);
    const error = new Error("Format non pris en charge. Choisissez une image JPEG, PNG ou WebP.");
    error.status = 400;
    cb(error);
  },
});
