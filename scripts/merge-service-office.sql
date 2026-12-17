-- Gatepass only. Run with the updated plant catalogue and HRMS branch aliases.
SET XACT_ABORT ON;
BEGIN TRY
 BEGIN TRANSACTION;
 IF DB_NAME()<>N'Gatepass' OR @@SERVERNAME<>N'VM-CSLHR'
   THROW 51000,'Unexpected database.',1;
 DECLARE @moves TABLE(src int PRIMARY KEY, label nvarchar(256), dest int, expected int);
 INSERT @moves VALUES(4,'3/19 COMMON SERVICE GROUP',10,78),(19,'4/30 Common_Service_Group',10,2),
 (13,'2/2 Head Office',12,2),(15,'3/11 HEAD OFFICE',12,7);
 IF (SELECT COUNT(*) FROM dbo.plant_names p WITH(UPDLOCK,HOLDLOCK) JOIN @moves x ON p.plant=x.src AND p.name=x.label WHERE p.enabled=1)<>4
 OR (SELECT COUNT(*) FROM dbo.plant_names WITH(UPDLOCK,HOLDLOCK) WHERE enabled=1 AND
 ((plant=10 AND name='3/16 NSTP') OR (plant=12 AND name='3/22 MUMBAI OFFICE')))<>2
   THROW 51001,'Plant names or status changed.',1;
 IF EXISTS(SELECT 1 FROM @moves x WHERE x.expected<>(SELECT COUNT(*) FROM dbo.members m WITH(UPDLOCK,HOLDLOCK) WHERE m.plant=x.src))
 OR EXISTS(SELECT 1 FROM dbo.members m WITH(UPDLOCK,HOLDLOCK) LEFT JOIN @moves x ON m.plant=x.src
   WHERE m.plant IN(10,12) OR x.src IS NOT NULL GROUP BY COALESCE(x.dest,m.plant),m.employee_code HAVING COUNT(*)>1)
   THROW 51002,'Roster change or employee code conflict.',1;
 IF EXISTS(SELECT 1 FROM dbo.departments WITH(UPDLOCK,HOLDLOCK) WHERE plant IN(4,10,12,13,15,19))
 OR EXISTS(SELECT 1 FROM dbo.passes WITH(UPDLOCK,HOLDLOCK) WHERE plant IN(SELECT src FROM @moves))
 OR EXISTS(SELECT 1 FROM dbo.staff_imports WITH(UPDLOCK,HOLDLOCK) WHERE plant IN(SELECT src FROM @moves))
 OR EXISTS(SELECT 1 FROM dbo.members m WITH(UPDLOCK,HOLDLOCK) CROSS APPLY OPENJSON(m.register_access,'$.plants') j WHERE j.value IN('4','13','15','19'))
 OR EXISTS(SELECT 1 FROM dbo.hrms_config c WITH(UPDLOCK,HOLDLOCK) CROSS APPLY OPENJSON(c.settings,'$.branches') j WHERE JSON_VALUE(j.value,'$.plant') IN('4','13','15','19'))
   THROW 51003,'Review references to the source plants before migrating.',1;
 CREATE TABLE dbo.service_office_merge_backup(entity varchar(12),record_key nvarchar(300),old_plant int,new_plant int,old_name nvarchar(256),enabled int,PRIMARY KEY(entity,record_key));
 UPDATE m SET plant=x.dest
 OUTPUT 'member',deleted.email,deleted.plant,inserted.plant,NULL,deleted.enabled INTO dbo.service_office_merge_backup
 FROM dbo.members m JOIN @moves x ON m.plant=x.src;
 IF @@ROWCOUNT<>89 THROW 51004,'Unexpected assignment count.',1;
 UPDATE p SET enabled=0 OUTPUT 'plant',deleted.plant,deleted.plant,x.dest,deleted.name,deleted.enabled INTO dbo.service_office_merge_backup
 FROM dbo.plant_names p JOIN @moves x ON p.plant=x.src;
 IF @@ROWCOUNT<>4 THROW 51005,'Unexpected plant count.',1;
 INSERT dbo.security_events(at,actor,action,target,details)
 SELECT DATEDIFF_BIG(millisecond,'19700101',SYSUTCDATETIME()),ORIGINAL_LOGIN(),'plant.merge',CONVERT(nvarchar(12),src),
 CONCAT('{"destination":',dest,',"members":',expected,'}') FROM @moves;
 SELECT old_plant,new_plant,COUNT(*) moved,SUM(enabled) enabled FROM dbo.service_office_merge_backup WHERE entity='member' GROUP BY old_plant,new_plant;
 COMMIT;
END TRY
BEGIN CATCH
 IF @@TRANCOUNT>0 ROLLBACK;
 THROW;
END CATCH
