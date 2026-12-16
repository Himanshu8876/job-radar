# Job Radar Backend — Master Learning Roadmap

> **Language:** Simple Hinglish. Pehle everyday explanation, phir technical meaning.  
> **Goal:** Backend ko itna samajhna ki aap request ka poora path trace kar sako, important SQL explain kar sako, aur interview mein implemented feature aur future improvement ko alag rakh sako.

## Use this roadmap

Har chapter ko isi order mein padho. Pehle big picture samjho, phir database/API basics, phir individual features, aur end mein scale/concurrency scenarios.

| Order | File | Kya seekhoge | Iske baad aapko kya explain kar paana chahiye |
|---|---|---|---|
| 1 | [01_BACKEND_ARCHITECTURE.md](./01_BACKEND_ARCHITECTURE.md) | Request ka route, service, DB aur response tak ka safar; folder map | Frontend click se backend response tak ka flow |
| 2 | [02_DATABASE_AND_SQL_DEEP_DIVE.md](./02_DATABASE_AND_SQL_DEEP_DIVE.md) | Tables, relations, keys, indexes, SQL parameters, transactions | Kaunsa data kahan hai aur database usse kaise safe rakhta hai |
| 3 | [03_AUTHENTICATION_AND_APIS.md](./03_AUTHENTICATION_AND_APIS.md) | Signup/login, JWT, ownership, endpoints, responses | Login aur protected API request ka flow |
| 4 | [04_ATS_COLLECTORS_AND_JOB_PIPELINE.md](./04_ATS_COLLECTORS_AND_JOB_PIPELINE.md) | ATS adapters, pagination, normalization, upsert, job closing | External job board se reliable database record tak ka flow |
| 5 | [05_SKILL_EXTRACTION_AND_MATCHING_ENGINE.md](./05_SKILL_EXTRACTION_AND_MATCHING_ENGINE.md) | Description se skills aur profile-job score | Score ke components aur final number kaise banta hai |
| 6 | [06_BATCH_PROCESSING_AND_PERFORMANCE.md](./06_BATCH_PROCESSING_AND_PERFORMANCE.md) | OOM ka concept, batches, keyset cursor, transactions | Large job set ko limited memory mein process kaise karte hain |
| 7 | [07_BACKGROUND_QUEUE_AND_CONCURRENCY.md](./07_BACKGROUND_QUEUE_AND_CONCURRENCY.md) | Queue lifecycle, claims, locks, heartbeat, token, recovery | Crashed ya duplicate workers ke beech correctness kaise rakhein |
| 8 | [08_RESUME_APPLICATIONS_AND_EXTERNAL_SERVICES.md](./08_RESUME_APPLICATIONS_AND_EXTERNAL_SERVICES.md) | Resume, Cloudinary/Gemini, applications, profile skills | File upload aur application tracking ka actual request flow |
| 9 | [09_SCHEDULER_EMAIL_AND_DEPLOYMENT.md](./09_SCHEDULER_EMAIL_AND_DEPLOYMENT.md) | Cron, daily pipeline, Resend, Render/Neon setup, startup | Automated pipeline aur deployment ke operational risks |
| 10 | [10_BACKEND_INTERVIEW_QUESTIONS.md](./10_BACKEND_INTERVIEW_QUESTIONS.md) | Basic se advanced interview practice | Short, accurate Hinglish mein follow-up questions ka answer |

## Dependencies between chapters

```text
Architecture
  ├── Database + SQL
  │     ├── Authentication + APIs
  │     ├── ATS collection
  │     │     └── Skill extraction + matching
  │     │            └── Batch processing
  │     │                   └── Background queue
  │     └── Resume + applications
  └── Scheduler + deployment
          └── Interview practice (sab chapters ke baad)
```

`02_DATABASE_AND_SQL_DEEP_DIVE.md` ko pehle padhna useful hai, kyunki baaki backend code PostgreSQL queries par depend karta hai. Queue ko samajhne ke liye matching/batch chapter pehle padhne se clear hota hai ki background mein kaunsa kaam chal raha hai.

## Interview ke liye priority

### Must know
1. API request lifecycle aur authentication/ownership.
2. ATS adapter → normalized job → unique key/upsert → safe closure.
3. Matching formula, component scores, aur display filters.
4. Batch/keyset pagination se memory use kaise control hota hai.
5. Queue claim, `SKIP LOCKED`, worker token, heartbeat, stale recovery.

### Strong differentiators
1. SQL transactions aur constraints ka practical reason.
2. Partial unique indexes se duplicate active queue request kaise rokte hain.
3. Scheduler multiple instances mein duplicate run kyon kar sakta hai.
4. Current limitations ko honestly communicate karna.
5. Database/API/worker failure scenario ka answer.

## Recommended study schedule

- **Day 1:** Chapters 01–03. Diagram bana kar request + auth flow bolkar practice karo.
- **Day 2:** Chapter 04. Ek company ke ATS response se `NormalizedJob` tak ka flow samjhao.
- **Day 3:** Chapter 05. Ek candidate/job ka numerical score khud calculate karo.
- **Day 4:** Chapters 06–07. Worker crash aur Worker A/Worker B race ko whiteboard par samjhao.
- **Day 5:** Chapters 08–09. Resume upload, daily run, email retry aur deployment setup revise karo.
- **Day 6:** Chapter 10. Har answer ko pehle 30-second version, phir follow-up detail mein practice karo.

## Interview honesty rule

Har topic ke saath status label diya gaya hai:

- **IMPLEMENTED:** Current source mein code path maujood hai.
- **PARTIALLY IMPLEMENTED:** Kuch logic hai, lekin production wiring/coverage incomplete hai.
- **NOT IMPLEMENTED / NEXT STEP:** Recommendation hai; ise existing behavior mat bolo.

Agar exact value ya source detail yaad nahi ho, bolo: “Mera understanding yeh hai; exact threshold/query main source mein confirm karunga.” Galat certainty se yeh zyada professional hai.

## Final self-check

Study complete hone par bina notes ke:

- Ek authenticated request ko route se SQL response tak trace karo.
- Table relations aur 3 uniqueness rules batao.
- Collector failure mein live job ko galti se close hone se kaise bachate hain, explain karo.
- Sample match score calculate karo.
- Queue crash/reclaim race ko Worker A/Worker B ke example se explain karo.
- Current backend ki 3 limitations aur unke safe next steps batao.
