SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF COL_LENGTH('dbo.members','register_access') IS NULL
  ALTER TABLE dbo.members ADD register_access nvarchar(max) NULL;
EXEC sys.sp_refreshview 'dbo.hrms_members';
COMMIT;
