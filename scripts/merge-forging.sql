-- Gatepass only. Deploy the CH11 sync mapping before resuming scheduled sync.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF DB_NAME() <> 'Gatepass' OR NOT EXISTS (
 SELECT 1 FROM dbo.plant_names WITH (UPDLOCK,HOLDLOCK) WHERE plant=11 AND name='3/14 FORGING' AND enabled=1
) THROW 50000,'Check the Gatepass database and destination CH11.',1;
IF EXISTS (SELECT 1 FROM dbo.plant_names WITH (UPDLOCK,HOLDLOCK) WHERE plant=18)
BEGIN
 IF NOT EXISTS (SELECT 1 FROM dbo.plant_names WHERE plant=18 AND name='4/28 Forging')
   THROW 50001,'CH18 is not the expected Forging branch.',1;
 IF EXISTS (SELECT 1 FROM dbo.departments WITH (UPDLOCK,HOLDLOCK) WHERE plant=18)
 OR EXISTS (SELECT 1 FROM dbo.members m WITH (UPDLOCK,HOLDLOCK) CROSS APPLY OPENJSON(m.register_access,'$.plants') j WHERE j.value='18')
 OR EXISTS (SELECT 1 FROM dbo.hrms_config c WITH (UPDLOCK,HOLDLOCK) CROSS APPLY OPENJSON(c.settings,'$.branches') j WHERE JSON_VALUE(j.value,'$.plant')='18')
   THROW 50002,'Review new CH18 access or department mappings before merging.',1;
 IF EXISTS (SELECT 1 FROM dbo.members a WITH (UPDLOCK,HOLDLOCK) JOIN dbo.members b ON a.employee_code=b.employee_code WHERE a.plant=11 AND b.plant=18)
   THROW 50003,'Duplicate employee code between Forging branches.',1;
 -- Preserve original IDs for recovery without copying passwords or pass details.
 CREATE TABLE dbo.forging_merge_backup (entity nvarchar(32),record_key nvarchar(300),old_plant int,old_name nvarchar(256) NULL,PRIMARY KEY(entity,record_key));
 UPDATE dbo.members SET plant=11 OUTPUT 'members',deleted.email,deleted.plant,NULL INTO dbo.forging_merge_backup WHERE plant=18;
 UPDATE dbo.passes SET plant=11 OUTPUT 'passes',deleted.id,deleted.plant,NULL INTO dbo.forging_merge_backup WHERE plant=18;
 UPDATE dbo.trial_passes SET plant=11 OUTPUT 'trial_passes',deleted.id,deleted.plant,NULL INTO dbo.forging_merge_backup WHERE plant=18;
 UPDATE dbo.staff_imports SET plant=11 OUTPUT 'staff_imports',deleted.id,deleted.plant,NULL INTO dbo.forging_merge_backup WHERE plant=18;
 DELETE FROM dbo.plant_names OUTPUT 'plant_names',deleted.enabled,deleted.plant,deleted.name INTO dbo.forging_merge_backup WHERE plant=18;
END;
COMMIT;