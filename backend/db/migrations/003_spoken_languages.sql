BEGIN;

CREATE TABLE user_spoken_languages (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    position smallint NOT NULL,
    language varchar(40) NOT NULL,
    PRIMARY KEY (user_id, position),
    CONSTRAINT user_spoken_languages_position_ck
        CHECK (position BETWEEN 1 AND 8),
    CONSTRAINT user_spoken_languages_language_ck
        CHECK (length(btrim(language)) BETWEEN 1 AND 40)
);

CREATE UNIQUE INDEX user_spoken_languages_language_uk
    ON user_spoken_languages (user_id, lower(language));

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE user_spoken_languages TO tanawar_app;

COMMIT;
