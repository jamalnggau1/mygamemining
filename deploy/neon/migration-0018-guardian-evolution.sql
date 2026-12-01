-- Migrasi 0018: Evolusi Penjaga Gua dungeon (owner 2026-12-01).
-- Penjaga Gua kini BEREVOLUSI antar-minggu: bila dikalahkan dalam
-- satu minggu, penjaga minggu depannya lebih kuat — level +1,
-- HP maks +25, power +5 — TANPA BATAS (tanpa cap). Bila seminggu
-- TIDAK dikalahkan, minggu depan tetap sama. Statistik dasar baru
-- (revert dari Lv 200 / HP 150 / power 50): level 3, HP maks 100,
-- power 40. Kalah ronde lawan Lv 3 = 40% Serbu gugur (10% + 10% × 3).
--
-- Statistik evolusi harus BERTAHAN antar-minggu, sementara
-- settlement malas MENGHAPUS baris dungeon_week (migrasi 0016) —
-- jadi statistik disimpan di tabel PERSISTEN terpisah ini (satu
-- baris, id=1). Kenaikan diterapkan di settlement minggu yang
-- dikalahkan, TEPAT SEKALI: settlement hanya menaikkan bila klaim
-- deployment minggu itu berhasil (DELETE ... RETURNING) — panggilan
-- settlement berulang tidak menaikkan dua kali (pola yang sama
-- dengan klaim hadiah).
--
-- Fail-closed: tabel belum ada → kode memakai statistik dasar
-- (3/100/40); penjaga tetap spawn normal.
-- HARUS dijalankan di Neon SEBELUM push (getGameState + action
-- dungeon membaca tabel ini).
CREATE TABLE IF NOT EXISTS dungeon_guardian_state (
  id INTEGER NOT NULL PRIMARY KEY,
  level INTEGER NOT NULL DEFAULT 3,
  max_hp INTEGER NOT NULL DEFAULT 100,
  power INTEGER NOT NULL DEFAULT 40
);
INSERT INTO dungeon_guardian_state (id, level, max_hp, power)
  VALUES (1, 3, 100, 40)
  ON CONFLICT (id) DO NOTHING;
