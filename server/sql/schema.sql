-- Схема базы данных MySQL 8.0 для Rock n' Roll Racing (Browser Remake)
-- Кодировка utf8mb4_unicode_ci обеспечивает регистронезависимую уникальность nickname.

CREATE DATABASE IF NOT EXISTS rock_race
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE rock_race;

CREATE TABLE IF NOT EXISTS players (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nickname           VARCHAR(16) NOT NULL,
  token              CHAR(64) NOT NULL,
  hero_id            VARCHAR(24) NOT NULL DEFAULT 'jake',
  money              INT UNSIGNED NOT NULL DEFAULT 0,
  active_car         VARCHAR(24) NOT NULL DEFAULT 'dirt_devil',
  car_color          VARCHAR(16) NOT NULL DEFAULT 'red',
  owned_cars_json    JSON NOT NULL,
  upgrades_json      JSON NOT NULL,
  ammo_json          JSON NOT NULL,
  planet_index       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  division           CHAR(1) NOT NULL DEFAULT 'B',
  races_run          TINYINT UNSIGNED NOT NULL DEFAULT 0,
  score              INT UNSIGNED NOT NULL DEFAULT 0,
  total_score        INT UNSIGNED NOT NULL DEFAULT 0,
  total_money_earned INT UNSIGNED NOT NULL DEFAULT 0,
  total_races        INT UNSIGNED NOT NULL DEFAULT 0,
  total_wins         INT UNSIGNED NOT NULL DEFAULT 0,
  total_kills        INT UNSIGNED NOT NULL DEFAULT 0,
  sound_muted        TINYINT(1) NOT NULL DEFAULT 0,
  difficulty         VARCHAR(12) NOT NULL DEFAULT 'normal',
  created_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_players_nickname (nickname),
  UNIQUE KEY uq_players_token (token),
  INDEX idx_players_leaderboard (total_score DESC, total_wins DESC, total_kills DESC, id ASC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS race_history (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  room_code      VARCHAR(8) NULL,
  mode           ENUM('single', 'online') NOT NULL DEFAULT 'online',
  track_id       VARCHAR(32) NOT NULL,
  planet_index   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  player_id      INT UNSIGNED NOT NULL,
  rank_pos       TINYINT UNSIGNED NOT NULL,
  score_earned   INT UNSIGNED NOT NULL DEFAULT 0,
  money_earned   INT UNSIGNED NOT NULL DEFAULT 0,
  kills          TINYINT UNSIGNED NOT NULL DEFAULT 0,
  finish_time_ms INT UNSIGNED NULL,
  finished_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_race_history_player
    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  INDEX idx_race_history_player (player_id, finished_at DESC),
  INDEX idx_race_history_finished (finished_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
