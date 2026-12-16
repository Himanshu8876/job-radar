# 05 — Skill Extraction aur Matching Engine

> **Scope:** Is guide mein matching ka real implementation aur uske saath minimum skill-extraction flow hai. Collector kaise text se skills nikalta hai, woh scope mein nahin hai. Source of truth: `src/services/matchingService.ts`; API display paths `src/routes/jobRoutes.ts` aur `src/server.ts`.

## 1. Engine ka seedha mental model

Socho har job ek scorecard hai. Profile ke structured skills aur preferences ko job ke structured requirements aur details ke saath compare karke engine six component scores nikalta hai, unka weighted average banata hai, phir result `job_matches` mein save karta hai. Generation sabhi active jobs ke liye hoti hai; display par alag filters lagte hain.

### Skill extraction ka compact view

Matching service extracted text par NLP chalakar skill nahin nikalti. Woh `job_skills` se `skill_id` aur `skill_type` (`REQUIRED` / `NICE_TO_HAVE`) leti hai, aur `user_profile_skills` mein usi `skill_id` ko dekhti hai. Isliye is stage par “extraction” ka practical output structured skill rows hain; un rows ko banane wala collector yahaan explain nahin kiya gaya.

```sql
LEFT JOIN user_profile_skills ups
  ON ups.skill_id = js.skill_id
 AND ups.user_profile_id = $1
```

- `js.skill_id`: job requirement ka canonical ID.
- `ups.skill_id`: profile ke paas wohi ID hai to match hota hai.
- `LEFT JOIN`: unmatched requirements bhi denominator mein rehte hain, magar `ups.skill_id` NULL hone se matched count mein nahin aate.
- **Important:** Is scoring path mein requirement groups ke OR alternatives implement nahin hain. Simple counts use hote hain: har `REQUIRED` row denominator mein count hoti hai. Ek group mein A **ya** B satisfy karne ka special logic nahin hai.

## 2. Skill score: required ko zyada weight

```text
requiredScore = (matchedRequired / totalRequired) × 100
niceScore     = (matchedNice / totalNice) × 100
skillScore    = requiredScore × 0.80 + niceScore × 0.20
```

Rules:

- Dono categories absent → `0`.
- Required rows absent lekin nice-to-have rows maujood → `requiredScore = 100`; nice score normal count hota hai.
- Nice-to-have rows absent → `niceScore = 0`.
- Result 2 decimal places par round hota hai.
- Matching bulk path inhi counts ko batch mein nikalta hai; per-job path `calculateSkillScore` bhi isi formula ko apply karta hai.

Example: 3 required mein 2 match, 2 nice-to-have mein 1 match:

```text
requiredScore = 2/3 × 100 = 66.67
niceScore     = 1/2 × 100 = 50
skillScore    = 66.67 × .80 + 50 × .20 = 63.34
```

## 3. Baaki paanch components

Saare components `0–100` range mein hain. Inke implementation ka condensed map:

| Component | Source rule | Example / caveat |
|---|---|---|
| **Role** | Preferred roles comma-separated parse hote hain. Alias title match → `100`; configured related role → `50`; warna `0`. | “Software Engineer” preference ke related-title map mein “web developer” aur “machine learning engineer” hain. |
| **Experience** | Min aur max dono absent → `100`; min absent ho to bhi `100`; experience min ko meet kare → `100`; zero ya kam → `0`; beech mein ho to `userExperience / experienceMin × 100`, capped. | 2 years vs 4-year minimum → `50`. `experience_max` score ko cap nahin karta. |
| **Seniority** | Job title keywords/rules se level infer hota hai, phir fixed score lookup hota hai. | Intern/Fresher `100`, Junior `90`, Standard `80`, Senior `30`, Staff/Lead `10`, Principal/Manager `5`, Executive `0`. Unmatched title default Standard. |
| **Location** | Preferred city aliases normalize hote hain; exact/preferred city aur remote/hybrid India cases ke rules. | Preferred city match `100`; India ka doosra/unspecified city `50`; international non-remote ya non-India remote `0`; job location missing `50`. |
| **Education** | Description mein bachelor keywords milen to profile degree mein bachelor keyword check hota hai. | Description missing ya clear bachelor requirement nahin → `100`; requirement hai aur degree recognized nahin → `0`. |

Yeh title/description heuristics hain, ML classifier nahin. Misal ke taur par seniority title se infer hoti hai; role score arbitrary semantic similarity nahin, explicit aliases/related-title lookup hai.

## 4. Overall weighted score — exact formula

`calculateOverallScore` in weights ko use karta hai:

```text
overall =
    skill       × 0.35
  + role        × 0.20
  + experience  × 0.20
  + seniority   × 0.15
  + location    × 0.05
  + education   × 0.05
```

Weights ka total `1.00` hai; final score 2 decimals par round hota hai. Skill sabse bada single component hai; role aur experience agle; location/education chhote tie-break-type contributions hain. Yeh overall score **display eligibility guarantee nahin** karta—neeche ke filters independently apply hote hain.

### Worked example (real formula ke saath)

Profile: required skills 2/3, nice skills 1/2; preferred role exact match; 4 years experience vs minimum 3; Standard title; preferred city; bachelor degree aur job description bachelor requirement.

| Component | Score | Weighted part |
|---|---:|---:|
| Skill | 63.34 | 63.34 × .35 = 22.169 |
| Role | 100 | 20 |
| Experience | 100 | 20 |
| Seniority | 80 | 12 |
| Location | 100 | 5 |
| Education | 100 | 5 |
| **Total** |  | **84.169 → 84.17** |

## 5. Generate, persist, phir display

`generateMatchesForUser` current active jobs ko score karta hai aur per-user/per-job match row insert ya update karta hai. Is run ke liye captured maximum job ID tak ka range process hota hai; batching ka detail `06_BATCH_PROCESSING_AND_PERFORMANCE.md` mein hai. Match persist hone ka matlab zaroori nahin ke UI mein dikhai bhi de.

Display query `getMatchesForUser` ke important conditions:

```sql
WHERE jm.user_profile_id = $1
  AND jm.role_score > 0
  AND jm.seniority_score >= 80
  AND j.closed_at IS NULL
  AND jm.location_score > 0
  AND (j.experience_min IS NULL
       OR j.experience_min <= up.experience_years)
  AND NOT EXISTS (
      SELECT 1 FROM applications a
      WHERE a.job_id = j.id
        AND a.user_profile_id = $1
  )
ORDER BY jm.score DESC
```

Line-by-line intent:

1. Sirf current profile ke saved matches.
2. Role `0` wale hide—partial `50` role allowed.
3. Sirf seniority score `80+`—Standard (80), Junior/entry (90/100) allowed; Senior (30) nahin.
4. Closed jobs hide.
5. Location score `0` hide—India different-city `50` allowed.
6. User ko job ka minimum experience meet karna hoga; min absent ho to allowed. Yeh display gate hai; saved experience score alag formula se banta hai.
7. Jis job par profile ne apply kar diya, woh hide.
8. Eligible jobs overall `score` descending order mein aate hain. **Overall-score minimum threshold nahin hai.**

Response `{ jobs, newJobs }` hota hai; `newJobs` `email_sent_at IS NULL` records ka count hai aur row mein `is_new` flag bhi hota hai.

## 6. API raaste aur access checks

- `GET /jobs/matches/:userId` (`routes/jobRoutes.ts`) aur `GET /profiles/:userId/matches` (`server.ts`) authenticated profile ko apne hi matches dekhne dete hain; doosre user ke liye `403`.
- `POST /profiles/:userId/generate-matches` complete profile check karta hai; missing profile `404`, missing required profile fields `422`, valid request `202` ke saath job ID/status deta hai.
- Matching ke liye profile completion check mein preferred roles, locations, experience aur at least one profile skill maanga jata hai. Yeh score ke har component ka hard prerequisite nahin—API submission gate hai.

## 7. Implementation status: kya hai / kya nahin

| Status | Meaning |
|---|---|
| **Implemented** | Structured skill-ID matching; weighted component formula; role/title aliases; experience, location, seniority, education heuristics; score/reason save; eligible-match filters. |
| **Not implemented in this score path** | Requirement-group OR semantics; “one of these alternate skills satisfies a group” scoring. Counts simple hain. |
| **Not implied by code** | NLP extraction, learned ranking model, overall-score cutoff, ya display filters ko scoring formula mein merge karna. |

### What-if

- **Agar required skills 0 aur nice skills 2/2 hon?** Required score default `100`; nice score `100`; skill score `100`.
- **Agar job par skills hi na hon?** Skill score `0` (dono totals zero); baaki components phir bhi calculate hote hain.
- **Agar score high, par role score 0 ho?** Row save ho sakti hai, lekin current matches list mein nahin aayegi.
- **Agar senior job ka overall score achha ho?** `seniority_score >= 80` gate fail hone se display se bahar.
- **Agar location score 50 ho?** Display mein allowed; sirf zero location score blocked.

## 8. Interview Q&A

**Q: Skill score 35% kehne ka matlab kya har required skill ko 35%?**  
A: Nahin. Pehle required-vs-nice weighted skill component banta hai; phir woh final score ka 35% hota hai.

**Q: Requirement group mein do alternatives hon aur candidate ek jaanta ho to?**  
A: Is implementation mein groups ka OR rule nahin. Simple row counts denominator bante hain; alternate semantics is code se assume nahin karni chahiye.

**Q: Saved match UI mein kyun nahin dikh raha?**  
A: Role, seniority, closed state, location, minimum experience, ya existing application filter mein se koi fail ho sakta hai.

**Q: Skill-based system “extraction” kahan karta hai?**  
A: Is matching service mein extraction nahin; yeh `job_skills` aur `user_profile_skills` ke normalized IDs compare karti hai.
