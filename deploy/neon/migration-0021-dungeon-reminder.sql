-- Migrasi 0021: pengingat buka Gua Kegelapan (owner 2026-12-04).
-- Satu baris per jendela (window_start = Sabtu 00:00 WITA pembuka).
-- Klaim atomik (INSERT ... ON CONFLICT DO NOTHING + RETURNING) di
-- runDungeonReminder mencegah double-kirim bila cron jalan dua
-- kali / retry. Bila pengiriman gagal total (throw), klaim
-- dihapus lagi supaya cron berikutnya bisa mencoba ulang.
CREATE TABLE IF NOT EXISTS dungeon_reminders (
  window_start TIMESTAMPTZ PRIMARY KEY,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
