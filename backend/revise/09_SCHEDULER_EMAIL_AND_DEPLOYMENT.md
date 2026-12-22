# 09 — Scheduler, Email aur Deployment

## 1. Daily automation ka simple meaning

**Simple Hinglish:** Roz ek fixed time par backend company career pages check karta hai, new jobs database mein save karta hai, profiles ke matches banata hai, aur new matches ka email bhejta hai.

**Technical meaning:** `node-cron` process ke andar scheduled callback chalata hai. Callback Job Radar ka daily pipeline invoke karta hai. Ye managed cloud cron nahi; ye running Node process ka in-memory scheduler hai.

## 2. Daily run ka flow

`backend/src/scheduler/jobScheduler.ts` mein daily flow:

```text
09:00 Asia/Kolkata
  → runDailyPipeline("scheduled")
  → runAllCollectors()
  → users ki list
  → har user ke liye matching
  → qualifying new matches read
  → Resend digest email
  → email successful ho to email_sent_at update
  → run summary/duration log
```

### Har step kyon?

1. **Collectors pehle:** Matching ko latest available jobs par chalana hai.
2. **Per-user matching:** Har candidate ka skill/preferences alag hain.
3. **New match filter:** Already emailed matches ko next digest mein dobara include na karne ka intent.
4. **Send before mark:** Email send fail ho to records “sent” mark nahi hote; later run retry kar sakta hai.
5. **Run ID/logs:** Ek run ke collection/matching/email messages ko logs mein correlate karna easier hota hai.

Current daily matching users ko sequentially process karti hai—ek user ka matching/email block finish hone ke baad agla user. Isse ek hi run ke andar load controlled hota hai, par total run duration users ke saath badhta hai.

## 3. Cron expression samjho

```ts
cron.schedule("0 9 * * *", callback, {
  timezone: "Asia/Kolkata",
});
```

| Hissa | Meaning |
|---|---|
| `0` | minute 0 |
| `9` | hour 9 |
| `*` | har din-of-month |
| `*` | har month |
| `*` | har weekday |
| `timezone` | India timezone mein 09:00 local time |

`server.ts` application startup par `startJobScheduler()` call karta hai. `node-cron` tabhi chalega jab Node server process alive ho.

### Multiple instance risk

**Simple:** Agar ek office ke do employees dono apni ghadi par same task chalayein, kaam double ho sakta hai.  
**Actual risk:** Agar Render par app ke 2 instances hon, har process apna cron schedule start karega. Code mein distributed lock/singleton scheduler guard nahi hai. Dono full collection/matching/email pipeline start kar sakte hain.

- **IMPLEMENTED:** Cron expression aur timezone configured hain.
- **NOT IMPLEMENTED:** Cross-instance leader election/DB lock.
- **Next step:** Scheduler ko separate one-replica worker mein chalana ya database advisory lock/distributed scheduler use karna.

## 4. Email notification behavior

`backend/src/services/emailService.ts` Resend SDK ke through `sendEmail(to, subject, html)` call karta hai. Provider error object aaye to helper log karke throw karta hai. Daily pipeline:

1. `getMatchesForUser()` se user ke visible matches read.
2. `email_sent_at IS NULL` waale matches ko new identify.
3. HTML digest banata hai (job title, company, location, score, apply URL).
4. `sendEmail()` call karta hai.
5. Send success par `markJobsAsEmailed(jobIds, userId)` se timestamp set hota hai.
6. Send fail par error log; matches sent-mark nahi hote.

**Exactly-once nuance:** Send successful ho aur uske baad DB mark fail ho jaye, agle daily run mein woh email dobara ja sakta hai. Isliye is workflow ko guaranteed exactly-once nahi bolna. Ye retry-friendly hai, lekin provider idempotency/event log ke bina duplicate email ka edge case hai.

**Privacy/quality note:** Email HTML ke liye user/job text template mein insert hota hai; production mein untrusted text ko HTML-escape/sanitize karna aur sender/domain configuration verify karna chahiye. Current service ka sender `Job Radar <onboarding@resend.dev>` hai.

## 5. Manual daily run aur script

- `POST /daily-run` same pipeline manually start karta hai, aur route abhi authentication-protected nahi hai.
- `backend/src/scripts/dailyRun.ts` daily pipeline function ko call karta hai aur result ke baad process exit code set karta hai.
- `backend/package.json` mein `daily-run` build karke compiled `dist/scripts/dailyRun.js` chalata hai.

**Risk:** Manual route request ko poori pipeline ke dauran open rakh sakta hai. Production mein isko admin auth + async job/status mechanism ya protected operations console banana safer hoga.

## 6. Startup aur deployment

Project README deployment ko **Render backend + Neon PostgreSQL** ke roop mein describe karta hai. Source code kisi live deployment ko prove nahi karta; environment variables platform dashboard mein verify karne hote hain.

### Local startup

```text
backend/.env load
  → npm run dev
  → ts-node-dev src/server.ts
  → Express setup + scheduler + queue worker start
  → app.listen(PORT || 8000)
```

### Build/start

```text
npm run build  → TypeScript src/ ko dist/ mein compile
npm start      → node dist/server.js
```

### Environment variables (server-side)

| Variable | Use |
|---|---|
| `PORT` | HTTP port; code fallback 8000 |
| `DATABASE_URL` | PostgreSQL connection |
| `JWT_SECRET` | Sign/verify JWT |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Resume upload |
| `GEMINI_API_KEY` | Resume extraction |
| `RESEND_API_KEY` | Notification email |
| `VITE_API_URL` | Frontend build ke API base URL; browser-visible config |

Secrets backend host ke environment mein rakho. `VITE_*` variables frontend build ke output mein ja sakte hain, isliye wahan secret mat rakho.

### SSL reality

`backend/src/config/db.ts` local hostnames par SSL disable aur remote DB par SSL enable karta hai, par remote config `rejectUnauthorized: false` hai. Connection encrypt hota hai, lekin server certificate verify nahi hota.

- **IMPLEMENTED:** Remote URL par TLS option on.
- **PARTIALLY IMPLEMENTED:** Certificate trust validation off.
- **NEXT STEP:** Provider ka CA/certificate trust config karke `rejectUnauthorized: true` use karna.

## 7. Production logs/debugging

Troubleshooting order:

1. HTTP service start hua? Startup log aur platform health dekho.
2. `GET /db-test` actual `SELECT NOW()` kar pa raha hai?
3. Deployed `DATABASE_URL` correct database ko point karta hai?
4. Required schema/migrations (`worker_token`) applied hain?
5. Scheduled/manual run ka `Run ID` logs mein search karo.
6. Collector summary: processed/skipped/failed counts aur job counts.
7. Matching: per-user/batch logs, duration, heap/RSS.
8. Queue: status, heartbeat timestamp aur failure result.
9. Email: send error aur mark-as-emailed update.
10. External service credentials/quota/network verify karo—credential values logs mein mat print karo.

`GET /` sirf API process alive hone ka signal deta hai; iska matlab DB, queue worker, ATS provider, Gemini ya Resend sab healthy hain, yeh prove nahi hota.

## 8. Interview questions

**Q: Cron schedule kahan run hota hai?**  
“Node process ke andar `node-cron` use hota hai, 09:00 `Asia/Kolkata`. Process down ho to in-process callback nahi chalega.”

**Q: Multiple API replicas ka kya issue?**  
“Har replica scheduler start karega. Distributed lock nahi hai, isliye duplicate daily runs ka risk hai. Scheduler ko one replica/dedicated worker ya DB lock ke saath chalana chahiye.”

**Q: Email ko duplicate hone se kaise bachate ho?**  
“Successful send ke baad matches par `email_sent_at` set hota hai. Lekin send ke baad DB update fail ho to duplicate retry possible hai; guaranteed exactly-once nahi.”

**Q: Health endpoint healthy hai, matching fail kyon?**  
“Root endpoint process liveness batata hai. DB connectivity, queue progress, external API aur email alag dependency checks hain.”

## Status recap

- **IMPLEMENTED:** 09:00 Asia/Kolkata cron, sequential daily matching, Resend call/error handling, success ke baad email marker, app startup par scheduler/worker start.
- **PARTIALLY IMPLEMENTED:** Email delivery dedupe (post-send DB marker, but not atomic/exactly-once), TLS encryption without certificate verification.
- **NOT IMPLEMENTED:** Multi-instance scheduler coordination, protected manual ops routes, full signal-based graceful shutdown, health/readiness checks for every dependency.
