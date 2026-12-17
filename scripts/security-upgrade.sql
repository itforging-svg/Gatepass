-- DBA migration for the existing GatePass database. Run before starting the new service.
SET XACT_ABORT ON;
IF DB_NAME() <> N'Gatepass' OR OBJECT_ID(N'dbo.members',N'U') IS NULL
  THROW 50001, 'Select the existing Gatepass application database.', 1;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.security_events',N'U') IS NULL
BEGIN
CREATE TABLE dbo.security_events(
 id bigint IDENTITY PRIMARY KEY, at bigint NOT NULL, actor nvarchar(300) NOT NULL,
 action nvarchar(80) NOT NULL, target nvarchar(500) NOT NULL,
 details nvarchar(max) NOT NULL CHECK(ISJSON(details)=1)
);
END;
IF DATABASE_PRINCIPAL_ID(N'gatepass_user') IS NOT NULL
BEGIN
 GRANT SELECT, INSERT ON dbo.security_events TO [gatepass_user];
 DENY UPDATE, DELETE, ALTER ON dbo.security_events TO [gatepass_user];
END;
COMMIT;
