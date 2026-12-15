CREATE TABLE dbo.plant_names(plant int PRIMARY KEY CHECK(plant>0),name nvarchar(256) NOT NULL,enabled int NOT NULL DEFAULT 1);
CREATE TABLE dbo.admin_access(owner_id nvarchar(300) PRIMARY KEY,salt nvarchar(128) NOT NULL,verifier nvarchar(256) NOT NULL);
CREATE TABLE dbo.members(email nvarchar(300) PRIMARY KEY,uid nvarchar(300) NULL,name nvarchar(200) NOT NULL,
 employee_code nvarchar(80) NOT NULL,plant int NOT NULL REFERENCES dbo.plant_names(plant),department nvarchar(120) NOT NULL,
 role nvarchar(20) NOT NULL CHECK(role IN ('Employee','HOD','Gate')),enabled int NOT NULL DEFAULT 1,
 coordinator int NOT NULL DEFAULT 0,person_id nvarchar(300) NULL,shop_floor int NOT NULL DEFAULT 0,approvers nvarchar(max) NULL,
 password_hash nvarchar(512) NULL,designation nvarchar(200) NULL,joining_date nvarchar(32) NULL,enroll_no nvarchar(80) NULL,grade nvarchar(120) NULL,register_access nvarchar(max) NULL);
CREATE UNIQUE INDEX members_uid ON dbo.members(uid) WHERE uid IS NOT NULL;
CREATE UNIQUE INDEX members_code ON dbo.members(employee_code) WHERE password_hash IS NOT NULL;
CREATE UNIQUE INDEX plant_employee_code ON dbo.members(plant,employee_code) WHERE enabled=1;
CREATE INDEX member_person ON dbo.members(person_id);
CREATE TABLE dbo.departments(plant int NOT NULL REFERENCES dbo.plant_names(plant),name nvarchar(120) NOT NULL,
 hod_email nvarchar(300) NULL,approvers nvarchar(max) NULL,PRIMARY KEY(plant,name));
CREATE TABLE dbo.passes(id int IDENTITY PRIMARY KEY,request_key nvarchar(80) UNIQUE NOT NULL,uid nvarchar(300) NOT NULL,
 name nvarchar(200) NOT NULL,employee_code nvarchar(80) NOT NULL,plant int NOT NULL,department nvarchar(120) NOT NULL,
 pass_date nvarchar(10) NOT NULL,due bigint NOT NULL,reason nvarchar(max) NOT NULL,status nvarchar(32) NOT NULL,
 out_at bigint NULL,in_at bigint NULL,updated bigint NOT NULL,history nvarchar(max) NOT NULL CHECK(ISJSON(history)=1),requested_by nvarchar(300) NULL);
CREATE TABLE dbo.trial_passes(id int IDENTITY PRIMARY KEY,request_key nvarchar(80) UNIQUE NOT NULL,uid nvarchar(300) NOT NULL,
 name nvarchar(200) NOT NULL,employee_code nvarchar(80) NOT NULL,plant int NOT NULL,department nvarchar(120) NOT NULL,
 pass_date nvarchar(10) NOT NULL,due bigint NOT NULL,reason nvarchar(max) NOT NULL,status nvarchar(32) NOT NULL,
 out_at bigint NULL,in_at bigint NULL,updated bigint NOT NULL,history nvarchar(max) NOT NULL CHECK(ISJSON(history)=1),requested_by nvarchar(300) NULL);
CREATE UNIQUE INDEX single_open_exit ON dbo.passes(uid) WHERE status='Out';
CREATE UNIQUE INDEX trial_single_exit ON dbo.trial_passes(uid) WHERE status='Out';
CREATE INDEX passes_by_scope ON dbo.passes(plant,department,status);
CREATE INDEX submitted_passes ON dbo.passes(requested_by,plant,department);
CREATE TABLE dbo.staff_imports(id nvarchar(80) PRIMARY KEY,plant int NOT NULL,imported_by nvarchar(300) NOT NULL,imported_at bigint NOT NULL,
 records int NOT NULL CHECK(records BETWEEN 1 AND 500),logins int NOT NULL,CHECK(logins BETWEEN 0 AND records));
CREATE TABLE dbo.hrms_config(id int PRIMARY KEY CHECK(id=1),settings nvarchar(max) NOT NULL,protected_password nvarchar(max) NULL,
 auto int NOT NULL DEFAULT 0,minutes int NOT NULL DEFAULT 15,next_at bigint NULL,last_success bigint NULL);
CREATE TABLE dbo.hrms_links(email nvarchar(300) PRIMARY KEY REFERENCES dbo.members(email),manager_email nvarchar(300) NULL,active int NOT NULL,last_seen bigint NOT NULL);
CREATE INDEX hrms_manager ON dbo.hrms_links(manager_email,active);
CREATE TABLE dbo.hrms_runs(id int IDENTITY PRIMARY KEY,started bigint NOT NULL,source nvarchar(50) NOT NULL,actor nvarchar(300) NOT NULL,
 status nvarchar(50) NOT NULL,summary nvarchar(max) NOT NULL,details nvarchar(max) NOT NULL);
GO

CREATE VIEW hrms_members AS
SELECT m.*,CASE WHEN m.role='Employee' AND EXISTS (
 SELECT 1 FROM hrms_links l WHERE l.manager_email=m.email AND l.active=1
) THEN 1 ELSE 0 END AS reports,
 h.active AS hr_active,h.manager_email AS hr_manager
FROM members m LEFT JOIN hrms_links h ON h.email=m.email;

GO

CREATE VIEW staff_routes AS
SELECT m.email, m.uid, m.person_id, m.employee_code, m.name, m.plant, m.department, m.role, m.shop_floor,
  COALESCE(m.approvers,d.approvers,
    CASE WHEN d.hod_email IS NOT NULL THEN N'["'+STRING_ESCAPE(d.hod_email,'json')+N'"]'
         WHEN d.plant IS NOT NULL THEN '[]'
         WHEN h.manager_email IS NOT NULL THEN N'["'+STRING_ESCAPE(h.manager_email,'json')+N'"]'
         WHEN h.email IS NOT NULL THEN '[]' END
  ) AS route
FROM members m
LEFT JOIN hrms_links h ON h.email=m.email
LEFT JOIN departments d ON d.plant=m.plant AND d.name=m.department
WHERE m.enabled=1;

GO

CREATE VIEW routed_passes AS
SELECT p.*,
  COALESCE(m.approvers,d.approvers,
    CASE WHEN d.hod_email IS NOT NULL THEN N'["'+STRING_ESCAPE(d.hod_email,'json')+N'"]'
         WHEN d.plant IS NOT NULL THEN '[]'
         WHEN h.manager_email IS NOT NULL THEN N'["'+STRING_ESCAPE(h.manager_email,'json')+N'"]'
         WHEN h.email IS NOT NULL THEN '[]' END
  ) AS route
FROM passes p
LEFT JOIN members m ON COALESCE(m.person_id,m.uid,'roster:' + m.email)=p.uid
  AND m.plant=p.plant AND m.department=p.department
LEFT JOIN hrms_links h ON h.email=m.email
LEFT JOIN departments d ON d.plant=p.plant AND d.name=p.department;
