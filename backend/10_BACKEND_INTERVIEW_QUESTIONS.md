# 10 — Job Radar Backend Interview Questions (Hinglish)

> Answers short aur simple Hinglish mein hain. Pehle direct answer do; follow-up aaye to implementation detail explain karo. Feature status ko exaggerate nahi karna.

## A. Architecture and API basics

### Q1. Backend request receive karke kya karta hai?
**Answer:** “Express method aur URL se route choose karta hai. Agar route protected hai to auth middleware token validate karta hai. Route input/ownership check karke service call karta hai; service DB ya external API se kaam karti hai; route status code aur JSON response bhejta hai.”

### Q2. Middleware aur service mein difference?
**Answer:** “Middleware common request check hai, jaise JWT verify karke user attach karna. Service business logic hai, jaise matches calculate/persist karna. Is project mein separation hai, lekin kuch routes direct SQL bhi chalati hain.”

### Q3. API `202 Accepted` kyun return karti hai?
**Answer:** “Match generation long-running hai. `202` batata hai ki request accept/queue hui, complete nahi hui. Frontend job ID se status poll karta hai.”

### Q4. Authentication aur authorization kya farq hai?
**Answer:** “Authentication identity check—kaun ho? Authorization permission check—kya is profile/resource ko access kar sakte ho? JWT valid hone ke baad bhi route user ID aur requested profile ID compare karta hai.”

### Q5. Kya sab endpoints protected hain?
**Answer:** “Nahi. Kuch profile listing, job/company/manual collection operations public hain. Isliye API map mein protection status verify karna important hai; production mein admin routes protect karne chahiye.”

## B. Database and SQL

### Q6. Parameterized query SQL injection se kaise bachati hai?
**Answer:** “SQL text aur input value alag pass hote hain. `$1` placeholder par string value bind hoti hai; user input SQL syntax ke roop mein execute nahi hota.”

### Q7. Database unique constraint app-level check se better kyon?
**Answer:** “App check concurrent requests mein race kar sakta hai. Unique constraint database ke andar final guarantee deta hai. App check friendly response ke liye, DB constraint correctness ke liye.”

### Q8. Transaction ka practical use?
**Answer:** “Related writes—jaise job row aur uski skills—ek saath commit ya rollback. Ek write fail ho to partial state se bach sakte hain.”

### Q9. Index add karne ka trade-off?
**Answer:** “Read/filter/sort fast ho sakta hai, par writes ko index update karna padta hai aur disk lagti hai. Query pattern ke hisaab se index choose karte hain.”

## C. ATS collection

### Q10. Alag ATS collectors kyun?
**Answer:** “Greenhouse, Lever, Ashby aur Workday ka API response/pagination alag hota hai. Adapter har source ko normalize karke same `NormalizedJob` format deta hai, baaki persistence pipeline common rehti hai.”

### Q11. Job duplicate kaise rokta hai?
**Answer:** “Source ke stable job ID ke saath `(source, source_job_id)` unique key use hoti hai. `ON CONFLICT` par existing row update hoti hai; title ko ID banana reliable nahi.”

### Q12. Collection incomplete ho to missing jobs close kyon nahi karte?
**Answer:** “Timeout ya partial page mein job sirf response se miss ho sakti hai. Complete snapshot ke bina ‘unseen = closed’ karna live jobs ko galat band kar sakta hai.”

### Q13. Workday jaise paginated source mein risk kya hai?
**Answer:** “Agar page fetch fail, response invalid, duplicate IDs, ya pagination forward na badhe, snapshot incomplete mark hona chahiye. Collector ka completeness signal closure step ko safe rakhta hai.”

## D. Skill extraction and matching

### Q14. Skill extraction AI se hoti hai?
**Answer:** “Job descriptions ke liye current skill service HTML clean karke DB dictionary/aliases ke against keyword matching karti hai. Resume parsing alag Gemini flow hai. Dono ko confuse nahi karna.”

### Q15. Score ko explain kaise karoge?
**Answer:** “Six components 0–100 par calculate hote hain: skill 35%, role 20%, experience 20%, seniority 15%, location 5%, education 5%. Weighted sum overall score deta hai. Display query extra eligibility filters bhi lagati hai.”

### Q16. 100 match score ka matlab guaranteed hire?
**Answer:** “Nahi. Ye heuristic ranking signal hai, hiring probability nahi. Keyword extraction aur profile data imperfect ho sakte hain; user ko match reason aur original posting dekhni chahiye.”

### Q17. Match calculate hua, par UI mein kyun nahi?
**Answer:** “Calculation/persistence aur display alag stages hain. Display query closed jobs, role score, seniority, location, experience aur existing application ke filters lagati hai.”

## E. Performance

### Q18. OOM ka matlab?
**Answer:** “Out-of-memory—Node process ko available heap se zyada data chahiye tha. Saare jobs/skills/matches ek saath memory mein rakhna set size badhne par unsafe hai.”

### Q19. Keyset pagination vs OFFSET?
**Answer:** “OFFSET pehle ke rows skip/scan karte hue large offset par mehenga ho sakta hai. Keyset `id > lastSeenId` se agla page leta hai; stable order aur fixed upper ID run ko predictable banate hain.”

### Q20. Batch size 250 kyun?
**Answer:** “Current code mein 250 jobs per page hai. Chhota batch peak memory aur transaction size ghata sakta hai, lekin DB round trips badha sakta hai. Is value ko real measurements se tune karna chahiye.”

## F. Queue and concurrency

### Q21. PostgreSQL queue kyun, Redis/BullMQ kyun nahi?
**Answer:** “Current scale/design mein PostgreSQL already dependency hai aur durable state/row locks deta hai, extra infra nahi chahiye. High throughput, delayed retries ya advanced scheduling ki need badhe to BullMQ/Redis evaluate kar sakte hain.”

### Q22. `FOR UPDATE SKIP LOCKED` kya karta hai?
**Answer:** “Selected row transaction ke dauran lock hoti hai; doosra worker locked row par wait karne ke bajaye usse skip karke next row claim kar sakta hai. Isse workers same queue item par compete nahi karte.”

### Q23. Worker token aur heartbeat alag kyun?
**Answer:** “Heartbeat liveness batata hai—worker abhi active hai? Token ownership batata hai—current write kaun kar sakta hai? Heartbeat alone stale worker ko fence nahi karta.”

### Q24. Worker A/Worker B race explain karo.
**Answer:** “A token-A ke saath job claim karta hai. A heartbeat band karta hai, recovery job requeue karti hai, B token-B se claim karta hai. A baad mein resume kare to DB update mein token-A current token se match nahi hota; A completion/write nahi kar sakta.”

### Q25. Worker crash ho to kya hota hai?
**Answer:** “Queue row DB mein rehti hai. Heartbeat rukne ke baad 15-minute threshold par stale recovery row ko queued kar sakti hai. Restart ke baad worker use phir claim karega. Current schema mein retry counter/backoff nahi.”

### Q26. Do workers ek row ko saath claim karen?
**Answer:** “Claim SQL row lock + `SKIP LOCKED` aur queued-status conditional update use karta hai. Ek hi worker successful transition karta hai; doosra locked row skip ya update miss karta hai.”

### Q27. Kya global worker concurrency limit hai?
**Answer:** “Polling worker khud ek active job track karta hai, lekin match API immediate processing path bhi schedule karta hai. Different profile requests parallel run kar sakti hain; app-wide concurrency cap abhi nahi.”

### Q28. Kya graceful shutdown fully implemented hai?
**Answer:** “Service worker ko stop-and-await function deta hai, aur test usse pool close se pehle call karta hai. Lekin server `SIGTERM`/`SIGINT` par is function ko call karne ka hook abhi nahi; full production wiring follow-up hai.”

## G. Resume, email, deployment

### Q29. Resume upload flow?
**Answer:** “JWT check, Multer memory storage, 5 MB/PDF MIME checks, Cloudinary upload, profile mein secure URL update. Extraction endpoint Gemini se JSON leta hai; current flow parsed data return karta hai, profile ko auto-update nahi karta.”

### Q30. Gemini retry kya karta hai?
**Answer:** “Current helper 503 response par maximum three retries exponential delay ke saath karta hai. Baaki errors ya exhausted retries throw hote hain. Empty/non-JSON output bhi failure hai.”

### Q31. Email failure ke baad duplicate ka risk?
**Answer:** “Email success ke baad `email_sent_at` set hota hai. Agar email send ke baad DB marker update fail ho, agle run mein duplicate send possible hai—exactly-once guarantee nahi.”

### Q32. Cron multiple replicas mein safe hai?
**Answer:** “Nahi by default. Har server process `node-cron` start karta hai, distributed lock nahi hai. Multiple replicas duplicate daily pipeline chala sakti hain. Single scheduler instance ya DB lock chahiye.”

### Q33. `/` health response ka matlab DB healthy?
**Answer:** “Nahi. Root response process alive batata hai. `/db-test` actual DB query chalata hai; worker/external APIs/email ko separately monitor karna hoga.”

## H. Senior follow-ups and honest trade-offs

### Common interviewer follow-ups

| Interviewer asks | Follow-up | Strong Hinglish answer |
|---|---|---|
| PostgreSQL queue kyon? | Do backend instances same job claim karein to? | “Queue existing DB mein durable hai. Row locking + `SKIP LOCKED` same row ka competing claim handle karte hain; different rows multiple instances claim kar sakti hain.” |
| `SKIP LOCKED` kyon, simple `SELECT` kyon nahi? | Worker claim ke baad crash ho to? | “Simple SELECT row reserve nahi karta, dono workers same job dekh sakte hain. Atomic lock/update claim se duplicate processing kam hoti hai; crash ke baad heartbeat stale ho to recovery job requeue kar sakti hai.” |
| Worker token kya solve karta hai? | Agar Worker A lease lose karke wapas aa jaye? | “A ka purana token DB ke current token se match nahi karega, isliye uska heartbeat/status update reject hota hai. Batch ownership check uske agle writes ko bhi rokne ke liye hai.” |
| Email duplicate kaise rokoge? | Email provider success ke baad DB update fail ho? | “Current flow mein duplicate possible hai. Exactly-once ke liye provider idempotency key/outbox/event record aur retry strategy chahiye.” |
| Daily cron safe kaise hai? | App ke 2 replicas hon to? | “Current cron process-local hai, dono replicas chala sakti hain. Single scheduler instance ya distributed lock chahiye.” |
| Worker graceful stop hota hai? | SIGTERM par kaun stop callback call karta hai? | “Worker stop-and-await API hai, par server signal hook abhi call nahi karta; isliye server-level graceful shutdown follow-up hai.” |

### Q34. Partial matching batch fail ho to?
**Answer:** “Pehle ke committed batches DB mein reh sakte hain; failed batch transaction rollback hoti hai. Rerun upsert ke kaaran same profile/job pair duplicate nahi banta. Queue attempts/partial progress ko observability aur status se handle karna chahiye.”

### Q35. Profile skills badalne par scores fresh kaise honge?
**Answer:** “Matching generation dobara chalani hoti hai; service batch ko current skill mapping ke basis par recompute/upsert karta hai. API queue active job reuse karti hai.”

### Q36. Production hardening ke top 3 changes?
**Answer:** “Operational endpoints/auth coverage tighten, request schema + rate limits add, aur worker/scheduler ko deployment lifecycle/replica count ke saath coordinate karna. Saath mein TLS certificate verification, retries/backoff aur automated integration tests.”

### Q37. Is implementation ka biggest design trade-off?
**Answer:** “PostgreSQL queue infra simple rakhta hai aur durable state deta hai; badle mein queue scheduling/retry/concurrency features khud implement karne padte hain. Current worker intentionally simple hai, high-throughput distributed work ke liye richer queue future option hai.”

## 30-second project answer

> “Job Radar ka backend Express/TypeScript aur PostgreSQL par hai. ATS-specific adapters postings ko common job shape mein normalize karte hain; source ID unique key se upsert hota hai aur complete snapshot par hi missing jobs close hote hain. Matching weighted skills/role/experience/seniority/location/education score use karta hai. Large sets keyset pages mein process hote hain. Long match generation PostgreSQL queue mein jata hai; `SKIP LOCKED`, worker token aur heartbeat duplicate/stale worker risk ko control karte hain. Main current gaps ko bhi clearly identify karta hoon—jaise global concurrency cap, retries/backoff aur server signal-based shutdown.”
