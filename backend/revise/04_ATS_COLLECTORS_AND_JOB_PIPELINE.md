# ATS Collectors aur Job Pipeline — Hinglish Guide

Yeh guide current source code ke behavior ko explain karti hai—collector interfaces se lekar API data normalization, job/skill persistence aur safe closure tak. Examples samjhane ke liye hain; runtime output company aur ATS response ke hisaab se badlega.

## 1. Big picture: data ka safar

```text
active company
    ↓ ats_type + ats_identifier
createCollector()
    ↓
ATS collector → { jobs: NormalizedJob[], isComplete }
    ↓
runCollector()
    ├─ bulkSaveJobs() → jobs upsert + extracted skill links
    └─ complete snapshot ho tab markMissingJobsAsClosed()
```

Isse courier analogy se samjho: har ATS apna alag envelope bhejta hai, collector usse ek standard parcel (`NormalizedJob`) banata hai, aur service us parcel ko database mein save karti hai. `isComplete` receipt batata hai ki poora expected shipment aaya ya nahi.

`collectorService.ts` active companies ko database se load karta hai. `runAllCollectors()` ek waqt mein maximum 10 companies process karta hai; batch khatam hone ke baad agla batch shuru hota hai. `runCompanyCollector(id)` ek active company chalata hai. `createCollector()` ATS type ko lowercase karke `greenhouse`, `lever`, `ashby`, ya `workday` collector banata hai. Unknown type par `Unsupported ATS type` error hota hai; all-company runner use “skipped” count karta hai.

## 2. Shared interface aur `NormalizedJob`

`jobCollector.ts` ka contract:

```ts
export interface JobCollectionResult {
    jobs: NormalizedJob[];
    isComplete: boolean;
}

export interface JobCollector {
    collectJobs(): Promise<JobCollectionResult>;
}
```

- Har adapter `collectJobs()` implement karta hai.
- Collector promise se jobs aur snapshot completeness dono return karta hai.
- `isComplete: false` ka matlab “koi job mat save karo” nahi hai. Partial jobs save ho sakte hain, lekin unke basis par purani jobs close nahi hoti.

`types.ts` ka common record:

| Field | Zaroori? | Matlab |
|---|---:|---|
| `source`, `sourceJobId` | Haan | ATS identity aur us ATS mein job ki ID |
| `title`, `description`, `applicationUrl` | Haan | Job ka core content aur apply link |
| `location`, `country`, `employmentType`, `workplaceType` | Nahi | Adapter se milne wale optional attributes |
| `experienceMin`, `experienceMax` | Nahi | Description se nikala gaya experience |
| `postedAt`, `updatedAt` | Nahi | ATS ke paas ho to dates |

Ek hi `sourceJobId` alag ATS mein ho sakta hai; persistence identity `(source, sourceJobId)` hai, sirf ID nahi.

## 3. Adapters aur response normalization

### Greenhouse

- Board token `atsIdentifier` se aata hai.
- Ek `GET` request hoti hai: `https://boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true`.
- `data.jobs` array na ho to collector error throw karta hai.
- Snapshot complete tabhi hai jab `meta.total` non-negative integer ho aur uske barabar jobs receive hue hon. Is adapter mein pagination loop nahi hai.
- `id` string ban kar `sourceJobId` hota hai; `content` description hai; `absolute_url` application URL.
- `updated_at` ko `updatedAt` banata hai; `postedAt` is mapping mein `undefined` rehta hai.
- Location se country nikalne par India/US/Canada/UK ke liye codes aate hain; baaki ke liye parsed country text. “Remote” location ke aakhri segment par ho to pichhla segment country maana ja sakta hai.
- Employment type title se pehle infer hota hai, phir description se; workplace type location + description ke text mein hybrid, remote, on-site keywords se infer hota hai.
- Description se shared `extractExperience()` min/max nikalta hai.

### Lever

- Company slug se `/v0/postings/{slug}` endpoint banta hai; query parameters `mode=json`, `skip`, `limit` hain.
- Page size `100` hai. `skip` pehle `0` hota hai, phir current page ke posting count se badhta hai.
- Collector postings ko validate karta hai: har item ke paas non-empty string `id`, string `text`, aur `hostedUrl` ya `applyUrl` hona chahiye.
- Description `descriptionPlain`, warna `description`, ke saath `lists` ke `text` aur `content` se banta hai.
- Location/commitment `categories` se, application URL `applyUrl || hostedUrl` se aata hai. `createdAt` number ho to `postedAt` date banta hai.
- `workplaceType` ATS field ko prefer karta hai; warna location aur plain description mein “remote” ho to `Remote` infer karta hai.
- `LEVER_REQUEST_TIMEOUT_MS`, `LEVER_COMPANY_TIMEOUT_MS`, aur `LEVER_MAX_PAGES` environment settings positive finite numbers hon to use hoti hain; defaults respectively 30,000 ms, 120,000 ms, aur 50 pages hain.
- Loop do consecutive empty pages aane tak chalta hai. Max-page limit, timeout, malformed response/posting, duplicate ID, ya request/HTTP problem snapshot ko incomplete banate hain. 404 board bhi incomplete hai. Kuch transient status (429, 5xx, 408, 425) par code retry nahi karta; collection incomplete return karta hai.
- Company timeout aur request timeout par current implementation jobs ko empty karke incomplete return kar sakti hai; kuch anya failures tak aaye partial jobs ke saath incomplete return karte hain.

### Ashby

- `GET https://api.ashbyhq.com/posting-api/job-board/{boardName}` ek hi baar hota hai; pagination nahi hai.
- `jobs` array missing/invalid ho to error throw hota hai.
- `isComplete` sirf `apiVersion === "1"` par true hai; version missing/unsupported ho to jobs phir bhi normalize hote hain par snapshot incomplete hota hai.
- `id`, `title`, `descriptionHtml`, `location`, `employmentType`, `workplaceType` seedhe mapped hain. Description se experience parse hota hai.
- Location mein “india” ho to `country: "IN"`; warna country undefined rehta hai.
- `publishedAt` ho to `postedAt` banta hai. Apply URL `applyUrl || jobUrl` hai.

### Workday — identifier, listing pages aur detail response

`atsIdentifier` slash-separated hai: pehla part tenant hai. Agar doosra part `wd` se shuru ho (jaise `wd5`), woh pod hai aur baaki parts site hain. Agar pod diya hi nahi, source `wd12` default karta hai aur doosre part se site banata hai. Tenant ya site empty ho to constructor error throw karta hai.

Listing URL ka roop:

```text
https://{tenant}.{pod}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs
```

Yeh `POST` request JSON body ke saath bheji jaati hai. Source ka pagination core:

```ts
const limit = 20;
let offset = 0;
let expectedTotal: number | undefined;

body: JSON.stringify({
    appliedFacets: {},
    limit,
    offset,
    searchText: "",
})

// ... response parse aur jobPostings array validation ...
if (expectedTotal === undefined) {
    if (
        typeof data.total === "number" &&
        Number.isFinite(data.total) &&
        data.total >= 0
    ) {
        expectedTotal = data.total;
    } else {
        isComplete = false;
    }
}

if (
    expectedTotal !== undefined &&
    offset + data.jobPostings.length >= expectedTotal
) {
    if (seenPaths.size < expectedTotal) {
        isComplete = false;
    }
    break;
}

if (data.jobPostings.length < limit) {
    isComplete = false;
    break;
}

offset += limit;
```

Line-by-line:

1. `limit = 20`: har request mein 20 listing items maange jaate hain.
2. `offset = 0`: pehli request pehle item se start hoti hai.
3. Body mein `appliedFacets`, `limit`, `offset`, `searchText` Workday CXS API ko bheje jaate hain.
4. Pehli valid listing response ka finite, non-negative `total` expected count banta hai. Missing/invalid total completeness ko false karta hai.
5. Current offset + page length expected total tak pahunch jaaye to paging rukti hai; unique valid paths expected count se kam hon to snapshot incomplete.
6. Expected total tak pahunchne se pehle short page aaye to incomplete mark karke stop.
7. Page full ho aur end condition na aaye to offset 20 se badhta hai.

Collector `externalPath` ko unique set mein rakhta hai, repeated paths dobara process nahi karta. Listing errors par Workday 15-second `AbortSignal.timeout` use karta hai; fetch failure, non-OK response, invalid JSON, ya `jobPostings` array missing ho to incomplete mark karke listing loop rokta hai. Pehli page par debug logging total aur sample postings print karti hai.

**India filter:** pehle listing data mein `externalPath` ya `locationsText` ke andar India aur listed Indian city names ka regex match dekha jaata hai. Sirf matched India postings ke detail endpoint par GET hoti hai. Detail request mein `Accept: application/json` aur 15-second timeout hai. Detail request/JSON fail ho, ya `jobPostingInfo.id`/`title` missing ho, to us item ko skip karke `isComplete = false` hota hai; doosri details phir bhi process hoti hain.

Detail se normalization:

```ts
const locationParts = [
    info.location,
    ...(info.additionalLocations ?? []),
].filter(
    (location): location is string => Boolean(location)
);

jobs.push({
    source: "workday",
    sourceJobId: info.id,
    title: info.title,
    description,
    location:
        [...new Set(locationParts)].join(", ") ||
        posting.locationsText,
    country: info.country?.alpha2Code,
    employmentType: info.timeType,
    workplaceType: info.remoteType,
    experienceMin: experience.min,
    experienceMax: experience.max,
    applicationUrl:
        info.externalUrl ??
        `https://${this.tenant}.${this.pod}.myworkdayjobs.com${posting.externalPath}`,
});
```

- Location list se empty values nikalte hain, duplicate locations hata kar comma-separated string banate hain; koi detail location na ho to listing ka `locationsText` fallback hai.
- `country.alpha2Code`, `timeType`, aur `remoteType` optional country/type/workplace fields bante hain.
- `externalUrl` na ho to Workday host + listing path se application link banta hai.
- `jobDescription` missing ho to empty description use hota hai. `extractExperience()` se experience parse hota hai.
- Workday mapping mein `postedAt` aur `updatedAt` set nahi hote.

**Closure scope ka important behavior:** Workday collector India postings filter karta hai, lekin `markMissingJobsAsClosed()` ki query company ke sabhi jobs par hai, country ke hisaab se filter nahi karti. Isliye is setup mein Workday ke liye “complete” ka matlab source code ke collector ke hisaab se India-filtered snapshot complete hona hai; company ke existing non-India jobs bhi company-wide missing-job closure ke candidate ban sakte hain.

## 4. Snapshot complete hona aur safe closure

`runCollector()` collection shuru hone ka timestamp pehle capture karta hai, phir `collectJobs()` chalata hai:

1. Collector exception throw kare: closure call nahi hoti; error upar propagate hota hai.
2. `isComplete !== true`: jobs non-empty hon to bulk save hote hain, magar koi missing job close nahi hoti.
3. Incomplete aur empty jobs: zero counts return; bulk save ki zaroorat nahi.
4. Complete snapshot: jobs save hone ke baad hi `markMissingJobsAsClosed(companyId, collectionStartedAt)` call hoti hai.

Closure update unhi company jobs ko target karta hai jo `collectionStartedAt` se pehle `last_seen_at` rakhte hain aur abhi open hain. Bulk upsert returned jobs ka `last_seen_at` `CURRENT_TIMESTAMP` karta hai aur `closed_at = NULL` rakhta hai. Yaani wapas dikhi hui pehle-closed job reopen hoti hai; incomplete fetch ke kaaran missing jobs galti se close nahi honi chahiye.

**Note:** completeness har ATS mein ek jaisi guarantee nahi hai: Greenhouse count equality, Lever ka pagination/error logic, Ashby API version, aur Workday totals/pages/details alag checks hain. Closure safety `isComplete` flag par nirbhar hai; flag ki quality adapter ki checks tak hi hai.

## 5. Bulk upsert, dedupe aur transaction/chunking

`bulkSaveJobs(companyId, jobs)` ka flow:

1. In-memory `Map` key JSON array `[source, sourceJobId]` se duplicates hataata hai. Same key dobara aaye to baad wala record pehle wale ko replace karta hai. Empty input par zero stats.
2. `getAllSkills()` se skills catalog ek baar load hota hai; har unique description ke skills parallel extract hote hain.
3. Database mein existing `(source, source_job_id)` pairs select karke new/updated counters ka estimate banaya jaata hai.
4. Jobs 100 ke chunks mein insert/upsert hote hain. Har chunk ka alag `BEGIN`/`COMMIT` transaction hai.
5. PostgreSQL `ON CONFLICT (source, source_job_id)` par existing job fields update karta hai; `last_seen_at` refresh, `closed_at` reset. Naye rows ko bhi `last_seen_at` aur `closed_at` values milti hain.
6. Upsert se aaye IDs ke liye usi transaction mein old job-skill relations delete karke naye relations save hote hain. Isliye job rows aur unke skills ek chunk ke andar saath commit/rollback hote hain.
7. Skill relations 500 rows ke insert chunks mein likhe jaate hain. Duplicate `(job_id, skill_id)` par skill type/group update hota hai.
8. Chunk failure par us chunk ko rollback karne ki koshish hoti hai, phir error throw hota hai. Pehle se commit hue chunks rollback nahi hote. `runCollector()` bulk save throw hone par closure tak nahi pahunchta.

Database upsert ka key behavior:

```sql
ON CONFLICT (source, source_job_id)
DO UPDATE SET
    company_id = EXCLUDED.company_id,
    title = EXCLUDED.title,
    description = EXCLUDED.description,
    last_seen_at = CURRENT_TIMESTAMP,
    closed_at = NULL
```

Conflict ka matlab naya row duplicate banana nahi; existing row refresh karna hai. Source ke alawa fields bhi source code mein update hote hain, snippet mein mukhya identity/closure fields dikhaye gaye hain.

**Counts ka arth:** return ka `totalJobs` deduplicated unique input count hai, raw fetched count nahi. `newJobs`/`updatedJobs` initial existence query se classify hote hain; concurrent collectors ke saath yeh counters database upsert ke baad ka authoritative audit nahi hain.

## 6. Skill extraction aur persistence

- `cleanJobDescription()` HTML entities ko maximum teen baar decode karta hai, standalone “Qualifications” heading ko marker se preserve karta hai, HTML tags hataata hai, whitespace normalize aur text lowercase karta hai.
- `getAllSkills()` `skills` table se ID, name, type aur aliases laata hai.
- `findSkills()` name + comma-separated aliases ko complete word/phrase boundary par match karta hai, optional plural `s` allow karta hai, regex special characters escape karta hai. `SQL` ke liye special check “cloud SQL” phrase ko match se bachata hai.
- `extractJobSkills()` recognized required-section headings (jaise `requirements`, `minimum qualifications`) aur preferred headings (jaise `nice to have`, `preferred skills`) ke beech text classify karta hai. Ending headings par section band hota hai. Yeh fixed patterns/text matching hai, general semantic/AI extraction nahi.
- Required section ke explicit OR statements ko `findSkillGroups()` group karta hai; same `requirementGroup` ka matlab alternative skills hain. Required skill nice-to-have mein bhi mile to required ko priority milti hai.
- Single-job `saveJob()` purane links delete karke skills insert/update karta hai. Bulk path `bulkSaveJobSkills()` mein same delete/recreate logic aur batch upsert shared transaction client se hota hai.
- `job_skills` mein `skill_type` `REQUIRED` ya `NICE_TO_HAVE` hota hai; `requirement_group` OR relationship ko store karta hai. Existing skill catalog mein na hone wale naye skill names ko yeh flow khud `skills` table mein create nahi karta.

Example: description mein “Requirements: Python or Java. Nice to have: AWS.” ho aur yeh skills catalog mein hon, to Python/Java required OR group mein, AWS nice-to-have mein save ho sakta hai. Actual result headings, dictionary aur text matching par nirbhar hai.

## 7. Illustrative input → normalized output

Illustrative Lever posting:

```json
{
  "id": "abc-123",
  "text": "Backend Engineer",
  "descriptionPlain": "Requirements: Python; 3+ years of experience.",
  "categories": { "location": "Bengaluru", "commitment": "Full-time" },
  "createdAt": 1730000000000,
  "hostedUrl": "https://jobs.example/abc-123",
  "applyUrl": "https://apply.example/abc-123"
}
```

`LeverCollector` se illustrative normalized record:

```json
{
  "source": "lever",
  "sourceJobId": "abc-123",
  "title": "Backend Engineer",
  "description": "Requirements: Python; 3+ years of experience.",
  "location": "Bengaluru",
  "employmentType": "Full-time",
  "experienceMin": 3,
  "applicationUrl": "https://apply.example/abc-123"
}
```

`country`, `workplaceType`, `experienceMax`, aur `updatedAt` is sample mapping mein absent hain. Persistence ke baad source key ke liye ek job row upsert hoti hai aur description se catalog-matched skills link ho sakte hain. “Illustrative” values API se run ki hui output nahi hain.

## 8. Implemented / Partially implemented / Not implemented

Yeh labels scoped source files mein maujood behavior ko darshate hain; yeh roadmap ya external API guarantee nahi hain.

### IMPLEMENTED

- Chaar ATS adapters aur centralized factory dispatch.
- Shared `JobCollector`/`JobCollectionResult` contract aur `NormalizedJob`.
- Lever `skip`/`limit` pagination; Workday `limit`/`offset` pagination.
- Workday listing/detail error paths par incomplete snapshot marking.
- Duplicate normalized jobs ke in-memory dedupe, database conflict upsert, 100-job transaction chunks.
- Job-skill links ko bulk path mein job upsert ke transaction ke saath save karna.
- Incomplete/failed collection par missing-job closure se bachna; complete par old rows close karna.

### PARTIALLY IMPLEMENTED

- Snapshot completeness ka ek shared flag hai, par har ATS alag signal use karta hai; sab collectors ke liye common total/page verification nahi.
- Greenhouse aur Ashby single response use karte hain—Greenhouse count check karta hai, Ashby API version; in dono mein page-by-page recovery nahi.
- Workday list/detail failures record ko skip karke snapshot incomplete karte hain, lekin failed item retry nahi hota.
- Lever network/transient failures par incomplete return karta hai; configured timeout/page bounds safety dete hain, lekin retry/backoff nahi.
- Transactions har 100 jobs par hain, full company collection ke liye ek global transaction nahi. Later chunk fail ho to prior chunks committed rehte hain.

### NOT IMPLEMENTED (in inspected source)

- Sab ATS ke liye shared generic pagination framework.
- Automatic transient-error retry/backoff across the collectors.
- Skill catalog mein description se naye skills ka automatic creation.
- Missing-job closure ko country/region ke hisaab se scope karna; current closure query company-wide hai.
- API collectors ke beech ek universal “expected count” contract.

## 9. Agar yeh hissa hata diya jaaye to?

| Hissa | Hatane ka asar |
|---|---|
| Adapter/interface | Har ATS ka response alag rahega; common runner type-safe tarike se chala nahi paayega. |
| `isComplete` checks | Partial/API failure result ko full snapshot samajh kar valid jobs close ki ja sakti hain. |
| `source + sourceJobId` dedupe/upsert | Same source job duplicate rows ya conflicting writes bana sakta hai. |
| `last_seen_at` refresh / `closed_at = NULL` | Returned jobs purani/missing samajh kar close reh sakti hain. |
| Per-chunk transaction aur skill persistence | Job row aur skill links alag state mein reh sakte hain; bade SQL batches failure-prone honge. |
| Skill link cleanup | Description badalne ke baad purane skills/groups lage reh sakte hain. |

## 10. Interview questions aur short answers

**Q1. Collector abstraction ka fayda kya hai?**  
A. Har ATS adapter alag API samajhta hai, par runner ko ek hi `collectJobs()` contract aur `NormalizedJob` milta hai.

**Q2. `isComplete` kyun alag field hai?**  
A. Partial data useful ho sakta hai save karne ke liye, lekin usse “missing” jobs close karna safe nahi. Flag save aur closure decisions alag rakhta hai.

**Q3. Database duplicate job kaise pehchanta hai?**  
A. `(source, source_job_id)` identity par in-memory dedupe hota hai aur SQL `ON CONFLICT` existing row update karta hai.

**Q4. Bulk upsert poore company ke liye atomic hai?**  
A. Nahi. Har 100 jobs ka chunk apni transaction hai. Ek chunk atomic hai, par pehle committed chunks later failure par revert nahi hote.

**Q5. Workday pagination kaise aage badhti hai?**  
A. Listing POST har baar `limit: 20` bhejti hai; `offset` 0 se start hota hai aur full page/expected total na milne par 20 increment hota hai. `total`, duplicate paths, aur short pages completeness checks mein use hote hain.

**Q6. Workday details mein ek item fail ho to?**  
A. Us detail ko skip karke `isComplete = false` hota hai; baaki details process ho sakti hain. Runner partial jobs save karega, closure nahi karega.

**Q7. Skills requirement groups ka kya matlab hai?**  
A. Ek hi group ke skills OR alternatives hain; alag groups ko separate requirements ke roop mein represent kiya jaata hai. Yeh text matcher ke detected OR sentences par nirbhar hai.

**Q8. `newJobs` / `updatedJobs` counts hamesha exact honge?**  
A. Code existing rows pehle query karke counts banata hai, phir upsert karta hai. Concurrent writes mein yeh counts authoritative database audit nahi hain.

**Q9. Workday ke India filter ka closure se kya relation hai?**  
A. Collector India postings return karta hai, lekin closure query country filter nahi lagati. Isi liye company-wide old jobs closure ke scope mein aate hain.

