-- MySQL/MariaDB; run once before deploying code. Existing customer preferences are preserved.
ALTER TABLE users ADD COLUMN preferred_language ENUM('en','ta','hi','te','kn','ml','mr','bn','gu','pa','or','as','ur','sa','ne','brx','doi','ks','kok','mai','mni','sat','sd') NOT NULL DEFAULT 'en';
ALTER TABLE driver_profiles ADD COLUMN preferred_language ENUM('en','ta','hi','te','kn','ml','mr','bn','gu','pa','or','as','ur','sa','ne','brx','doi','ks','kok','mai','mni','sat','sd') NOT NULL DEFAULT 'en';
UPDATE users u JOIN customer_profiles p ON p.user_id=u.id SET u.preferred_language=CASE p.preferred_language WHEN 'TAMIL' THEN 'ta' ELSE 'en' END WHERE u.role='CUSTOMER';
CREATE INDEX idx_users_role_language ON users(role,preferred_language);
DELIMITER $$
CREATE TRIGGER multilingual_user_update AFTER UPDATE ON users FOR EACH ROW
BEGIN
 IF NEW.preferred_language <> OLD.preferred_language THEN
  IF NEW.role='DRIVER' THEN UPDATE driver_profiles SET preferred_language=NEW.preferred_language WHERE user_id=NEW.id;
  ELSEIF NEW.role='CUSTOMER' THEN UPDATE customer_profiles SET preferred_language=CASE NEW.preferred_language WHEN 'ta' THEN 'TAMIL' WHEN 'en' THEN 'ENGLISH' ELSE 'OTHER' END WHERE user_id=NEW.id;
  END IF;
 END IF;
END$$
CREATE TRIGGER multilingual_driver_insert BEFORE INSERT ON driver_profiles FOR EACH ROW
BEGIN
 SET NEW.preferred_language=COALESCE((SELECT preferred_language FROM users WHERE id=NEW.user_id),'en');
END$$
DELIMITER ;
