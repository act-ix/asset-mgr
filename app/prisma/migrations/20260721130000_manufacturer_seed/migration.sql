-- P4-02 (FR-102): manufacturer seed, category-tagged per the FR-102 minimum
-- lists. Idempotent (ON CONFLICT DO NOTHING) so re-deploys and hand-edited
-- rows are never overwritten — the list is App Admin-editable afterwards.
-- 'Other' backs the FR-101 "Other" dropdown entry (free-text via
-- assets.manufacturer_other) and sorts last in every category.

INSERT INTO "manufacturers" ("name", "categories", "sort_order")
VALUES
    ('Apple',       '{SMARTPHONE,TABLET,LAPTOP,DESKTOP}', 0),
    ('Samsung',     '{SMARTPHONE,TABLET,LAPTOP}',         0),
    ('Google',      '{SMARTPHONE,TABLET}',                0),
    ('Motorola',    '{SMARTPHONE}',                       0),
    ('OnePlus',     '{SMARTPHONE}',                       0),
    ('Xiaomi',      '{SMARTPHONE}',                       0),
    ('Sony',        '{SMARTPHONE}',                       0),
    ('Nokia (HMD)', '{SMARTPHONE}',                       0),
    ('Microsoft',   '{TABLET,LAPTOP}',                    0),
    ('Lenovo',      '{TABLET,LAPTOP,DESKTOP}',            0),
    ('Amazon',      '{TABLET}',                           0),
    ('Dell',        '{LAPTOP,DESKTOP}',                   0),
    ('HP',          '{LAPTOP,DESKTOP}',                   0),
    ('ASUS',        '{LAPTOP,DESKTOP}',                   0),
    ('Acer',        '{LAPTOP,DESKTOP}',                   0),
    ('MSI',         '{LAPTOP}',                           0),
    ('Razer',       '{LAPTOP}',                           0),
    ('Framework',   '{LAPTOP}',                           0),
    ('Intel (NUC)', '{DESKTOP}',                          0),
    ('Other',       '{SMARTPHONE,TABLET,LAPTOP,DESKTOP}', 100)
ON CONFLICT ("name") DO NOTHING;
