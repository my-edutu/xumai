-- Isolated fixture identities and funds. Their UUIDs are stable for the HTTP tests.
do $$
declare s text; u uuid; link uuid; policy uuid; item record;
begin
 update xum_monetization.program_controls set identity_bridge_enabled=true, qualification_enabled=true where singleton;
 insert into xum_monetization.policy_versions(policy_key,status,terms_version,dataset_license_version,effective_at)
 values('advanced-local-test','published','v1','v1',now()-interval '1 day') returning id into policy;
 foreach s in array array['admin','company','elsewhere','worker','other','reviewer','reviewertwo','guest'] loop
   u:=md5(s)::uuid;
   insert into auth.users values(u);
   insert into public.users(id,email,full_name,role) values(u,s||'@example.invalid',s,
      case when s='admin' then 'admin' when s in ('company','elsewhere') then 'company' else 'contributor' end);
   insert into xum_monetization.contributor_identity_links(clerk_subject,legacy_user_id,link_state,verified_at,verification_source,verification_reference)
    values('user_'||s,u,'verified',now(),'local_fixture','fixture-'||s) returning id into link;
   if s in ('company','elsewhere') then
     insert into public.company_profiles(id,company_name) values(u,s);
     update public.company_wallets set available_balance=1000000,currency='NGN' where company_id=u;
   end if;
   if s in ('worker','other','reviewer','reviewertwo') then
     for item in select * from jsonb_each('{"account_active":true,"verified_age_years":25,"age_evidence_verified":true,"email_verified":true,"phone_verified":true,"profile_completeness_percent":90,"academy_completed":true,"graded_qualification_tasks":10,"qualification_accuracy_percent":90,"approved_contributions":12,"accepted_terms_version":"v1","accepted_dataset_license_version":"v1","unresolved_serious_policy_violations":0,"unresolved_duplicate_flags":0,"unresolved_high_risk_fraud_flags":0,"residence_country":"NG"}'::jsonb) loop
       insert into xum_monetization.verified_evidence(identity_link_id,signal,signal_value,provenance,evidence_reference)
         values(link,item.key,item.value,'admin_attestation','test-'||s||'-'||item.key);
     end loop;
     perform xum_monetization.assess_contributor_v1(link,policy,'local-fixture-assessment-'||s);
   end if;
 end loop;
 insert into xum_advanced.staff_grants values('user_admin','fixture',null);
end $$;
