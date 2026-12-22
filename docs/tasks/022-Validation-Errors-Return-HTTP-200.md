# 022 — Return HTTP 400 for Validation Failures (Finding 22)

- **Source finding:** `CODE_REVIEW.md` → Detailed Findings → **Finding 22: Validation Errors Return HTTP 200**
- **Priority:** MEDIUM (correctness / API semantics); LOW implementation risk **only if the client handlers are updated at the same time**
- **Related findings (do NOT fix here):** Finding 27 (missing `return`), Finding 32 (global error middleware), Finding 38 (shared validation/error-response middleware), Finding 43 (shared HTTP response helpers), Finding 24/45 (dead code and `registration_v2.controller copy.js`)
- **Repository rules:** read `README.md`, `AGENTS.md`, and `CODE_REVIEW.md` before touching code. The codebase is in production. Do not perform broad refactors in this task.
- **Critical context — read before anything else:** The location in `CODE_REVIEW.md` is stale. `app/controllers/login.controller.js` no longer exists; the active login controller is `app/db_controllers/login.controller.js`. Also, the current login client (`public/assets/js/login.js`) has **no generic error handler** and the controller comments explicitly freeze the login response contract on HTTP 200. A backend-only status-code change will make validation failures silently stop working in the browser. This task must update the backend **and** the client handlers that consume the affected responses.

---

# 1. Task Title

**Return HTTP 400 for Input Validation Failures While Preserving Existing Response Bodies and User-Facing Behavior**

---

# 2. Objective

- Change validation-failure responses from HTTP 200 to HTTP 400 in the active validation-backed controllers, starting with:
    - `app/db_controllers/login.controller.js`
    - `app/db_controllers/registration_v2.controller.js`
    - the four Sequelize tier registration controllers
- Audit all other controllers that use `validationResult(req)` and return HTTP 200 when `!errors.isEmpty()`.
- Preserve the existing response body shape (`{ message: errors.array() }`) so existing consumers can be updated without changing the JSON contract.
- Update the browser AJAX handlers so invalid forms still display the same inline/server validation messages instead of silently doing nothing.
- Update the existing tests that currently assert HTTP 200 for validation failures.
- Add regression tests that pin the new status-code behavior.
- Expected end result: validation failures are distinguishable from successful responses in HTTP logs, monitoring, and API clients, without changing successful flows or password authentication failures.

---

# 3. Problem / Finding

## 3.1 Finding as documented

**Finding 22 — Validation Errors Return HTTP 200**

Current approach documented in `CODE_REVIEW.md`:

```js
return res.status(200).send({ message: errors.array() });
```

**Why this is suboptimal:**

- Validation failures should return `400 Bad Request`.
- Returning HTTP 200 makes successful and invalid requests indistinguishable to monitoring tools, API clients, crawlers, and security scanners.
- Logs and analytics cannot count input-validation failures by status code.

**Recommended approach from the finding:**

- Return `res.status(400)` for validation errors.
- Audit all other controllers for the same issue.

## 3.2 Verified current state in the working tree

This repository has changed since Finding 22 was written. Re-verify these facts before editing:

| Finding claim | Verified current state |
| --- | --- |
| `app/controllers/login.controller.js:15` | That file does not exist. The active controller is `app/db_controllers/login.controller.js`. The express-validator failure branch is at approximately line 58. |
| `app/db_controllers/registration_v2.controller.js:30` | Still accurate: the express-validator failure branch returns `res.status(200).send({ message: errors.array() })` near line 30. |
| Only two occurrences | There are more validation branches with the same `status(200)` pattern. See the audit table in Section 6. |
| No client impact mentioned | Several clients use only `.done()` / `success:` handlers. HTTP 400 bypasses those handlers. Client changes are mandatory for the affected forms. |

The active login controller currently contains:

```js
const errors = validationResult(req);
if (!errors.isEmpty()) return res.status(200).send({ message: errors.array() });

const credentials = mapLoginCredentials(req.body);
if (!credentials.email || !credentials.password) {
    return res.status(200).send({ message: MESSAGES.invalid });
}

try {
    const { ok, account } = await authService.authenticate(credentials);

    if (!ok) return res.status(200).send({ message: MESSAGES.rejected });

    req.session.user = buildSessionUser(account);
    return res.status(200).send({ message: MESSAGES.found });
} catch (error) {
    return res.status(500).send({ message: MESSAGES.serverError });
}
```

The controller also contains a comment stating the login response contract is frozen because `login.js` has no error handler. That comment must be updated as part of this task, because the contract is intentionally changing for validation errors only.

## 3.3 Scope distinction — validation failure vs authentication failure

Do not conflate these:

| Case | Current status | Target status | Reason |
| --- | --- | --- | --- |
| `express-validator` found invalid/missing input | 200 | **400** | Input validation failure |
| Login body missing email or password after validation | 200 | **400** | Fallback input validation failure |
| Email/password do not match any account | 200 | **200 — unchanged** | Authentication failure, not input validation. Changing to 401 is a separate API-contract decision. |
| Successful login | 200 | **200 — unchanged** | Success |
| Unexpected server/database failure | 500 | **500 — unchanged** | Server error |

The finding is about validation failures. It does not ask this task to redesign login authentication semantics.

## 3.4 Why this still matters

- The HTTP status is currently wrong in active registration and login flows whenever validation middleware rejects a request.
- Monitoring and log analysis cannot separate “user submitted an incomplete form” from “request succeeded”.
- The client-side behavior depends on the old status code, so the fix must be coordinated rather than backend-only.

---

# 4. Affected Functionality

## 4.1 General request path

```text
Browser form
   ↓
jQuery AJAX request
   ↓
Route (app/routes/index.js or app/routes/sequelize.route.js)
   ↓
express-validator middleware (where wired)
   ↓
Controller (validationResult)
   ↓
HTTP response (currently 200 on validation failure; target 400)
   ↓
Browser success/done handler (currently assumes 200)
```

## 4.2 Active endpoints with validation middleware wired

These are the highest-priority endpoints because the validation branch is actually reachable:

| Endpoint | Route file | Validation middleware | Controller |
| --- | --- | --- | --- |
| `POST /api/post/login-process` | `app/routes/index.js` | `middleware.login_process` | `app/db_controllers/login.controller.js` |
| `POST /api/v2/post/registration-v2` | `app/routes/sequelize.route.js` | `middleware.registration_v2` | `app/db_controllers/registration_v2.controller.js` |
| `POST /api/v2/post/small-scale-company-registration` | `app/routes/sequelize.route.js` | `middleware.smallScaleCompanyRegistrationValidation` | `app/db_controllers/small-scale-company-registration.controller.js` |
| `POST /api/v2/post/medium-scale-company-registration` | `app/routes/sequelize.route.js` | `middleware.mediumScaleCompanyRegistrationValidation` | `app/db_controllers/medium-scale-company-registration.controller.js` |
| `POST /api/v2/post/large-scale-company-registration` | `app/routes/sequelize.route.js` | `middleware.largeScaleCompanyRegistrationValidation` | `app/db_controllers/large-scale-company-registration.controller.js` |
| `POST /api/v2/post/trader-scale-company-registration` | `app/routes/sequelize.route.js` | `middleware.traderScaleCompanyRegistrationValidation` | `app/db_controllers/trader-scale-company-registration.controller.js` |

## 4.3 Controllers that contain the same validation branch but do not currently have validation middleware wired

These branches are effectively unreachable today because no validator populates the express-validator request contexts. They should still be audited for consistency, and the status change is isolated and safe:

- `app/db_controllers/support_messages.controller.js`
- `app/db_controllers/help-and-support.controller.js`
- `app/controllers/help-and-support-login.controller.js`
- `app/controllers/companyDetails.controller.js`
- `app/controllers/largeScaleCompanyRegistration.controller.js`
- `app/controllers/upgrade-to-traders.controller.js`
- `app/controllers/smallScaleCompanyRegistration.controller.js` (`exports.update` branch; the routed `exports.create` does not contain this branch)

Do not invent validation middleware for these routes in this task. That belongs to the shared-validation work in Finding 38.

## 4.4 Client handlers affected by the status change

| Endpoint | Browser file | Current behavior |
| --- | --- | --- |
| `/api/post/login-process` | `public/assets/js/login.js` | jQuery `success` handles 200; `error` only handles 429 |
| `/api/post/help-and-support-login-process` | `public/assets/js/help-and-support-login.js` | Same pattern; endpoint currently has no validation middleware, so no 400 is produced today |
| `/api/v2/post/registration-v2` | `public/assets/js/registration-v2.js` | jQuery `.done()` only |
| `/api/v2/post/small-scale-company-registration` | `public/assets/js/small-scale-company-registration.js` | jQuery `.done()` only |
| `/api/v2/post/medium-scale-company-registration` | `public/assets/js/medium-scale-company-registration.js` | jQuery `.done()` only |
| `/api/v2/post/large-scale-company-registration` | `public/assets/js/large-scale-company-registration.js` | jQuery `.done()` only |
| `/api/v2/post/trader-scale-company-registration` | `public/assets/js/traders-registration.js` | jQuery `.done()` only |

Reference-only client files that already contain server-validation display helpers:

- `public/assets/js/registration-v2.js` contains `displayServerValidation(message)`.
- `public/assets/js/small-scale-company-registration-validation.js` contains `displayServerValidation(message)`.
- `public/assets/js/medium-scale-company-registration-validation.js` contains `displayServerValidation(message)`.
- `public/assets/js/large-scale-company-registration-validation.js` contains `displayServerValidation(message)`.
- `public/assets/js/traders-registration-validations.js` contains `displayServerValidation(message)`.

Do not duplicate those helpers. Reuse them from the AJAX failure handler.

---

# 5. Investigation Phase

The coding agent must investigate before editing. Do not assume the tables above are exhaustive or that line numbers have not moved.

## 5.1 Search for every validation-failure response

Run these searches and record the output:

```bash
grep -rn "validationResult(req)" app/controllers app/db_controllers --include=*.js
grep -rn -B3 -A6 "errors.isEmpty()" app/controllers app/db_controllers --include=*.js
grep -rn "status(200).send" app/controllers app/db_controllers --include=*.js
```

For every result, determine:

1. Is the status 200 immediately inside an `if (!errors.isEmpty())` block?
2. If yes, is that controller method actually wired to a route?
3. If wired, is express-validator middleware attached to that route?
4. Is the branch reachable today?
5. Does a browser client consume that endpoint?
6. Does an existing test assert the current 200 behavior?

## 5.2 Inspect route wiring

```bash
grep -rn "login-process\|registration-v2\|scale-company-registration\|submit-email-if-help-and-suggest\|help-and-support-login-process\|update-company-details\|upgrade-to-traders" app/routes --include=*.js
```

Cross-check:

- `app/routes/index.js`
- `app/routes/sequelize.route.js`
- `app/middleware/index.js`
- `app/db_controllers/index.js`

## 5.3 Inspect client consumers

Search for every endpoint URL in `public/`:

```bash
grep -rn "api/post/login-process\|api/v2/post/registration-v2\|api/v2/post/small-scale-company-registration\|api/v2/post/medium-scale-company-registration\|api/v2/post/large-scale-company-registration\|api/v2/post/trader-scale-company-registration" public --include=*.js --include=*.ejs
```

For each AJAX call, determine:

- Is it using `success:` or `.done()` only?
- Does it already have an `error:` / `.fail()` handler?
- Does the handler check `429`? Preserve that behavior.
- Which function displays server validation errors for that page?

## 5.4 Inspect tests that pin the old contract

```bash
grep -rn "validation failure\|missing field\|statusCode, 200\|HTTP 200" test/login.test.js
grep -rn "xhr.status === 429" test/007-general-rate-limit.test.js
```

`test/login.test.js` currently contains tests asserting that validation failures and missing-field failures are HTTP 200. Those tests must be updated, not deleted.

## 5.5 Inspect the dead copy file before deciding anything

`app/db_controllers/registration_v2.controller copy.js` contains the same pattern. It is a dead development artifact covered by Finding 24/45. **Do not modify it in this task.** Do not delete it either; deletion belongs to the dead-code cleanup task.

## 5.6 Re-verify the actual `esc()` / validation behavior

The tier registration validators call `.escape()` and `.trim()`. Do not change validation rules. This task only changes the HTTP status returned when those validators have already produced errors.

---

# 6. File Impact Analysis

## 6.1 Backend

| File | Role | Action | Reason |
| --- | --- | --- | --- |
| `app/db_controllers/login.controller.js` | Active login controller | **MODIFY** | Validation branch returns 200; comment freezes old contract |
| `app/db_controllers/registration_v2.controller.js` | Active registration controller | **MODIFY** | Explicit Finding 22 target |
| `app/db_controllers/small-scale-company-registration.controller.js` | Active tier registration | **MODIFY** | Validation branch returns 200 |
| `app/db_controllers/medium-scale-company-registration.controller.js` | Active tier registration | **MODIFY** | Validation branch returns 200 |
| `app/db_controllers/large-scale-company-registration.controller.js` | Active tier registration | **MODIFY** | Validation branch returns 200 |
| `app/db_controllers/trader-scale-company-registration.controller.js` | Active tier registration | **MODIFY** | Validation branch returns 200 |
| `app/db_controllers/support_messages.controller.js` | Active support-message controller | **MODIFY** | Same pattern; no validator wired today |
| `app/db_controllers/help-and-support.controller.js` | Active support-registration controller | **MODIFY** | Same pattern; no validator wired today |
| `app/controllers/help-and-support-login.controller.js` | Legacy support login controller | **MODIFY** | Same pattern; no validator wired today |
| `app/controllers/companyDetails.controller.js` | Legacy company-details controller | **MODIFY** | Same pattern; no validator wired today |
| `app/controllers/largeScaleCompanyRegistration.controller.js` | Legacy registration controller | **MODIFY** | Same pattern; no validator wired today |
| `app/controllers/upgrade-to-traders.controller.js` | Legacy upgrade controller | **MODIFY** | Same pattern; no validator wired today |
| `app/controllers/smallScaleCompanyRegistration.controller.js` | Legacy registration controller | **INVESTIGATE / MODIFY if safe** | Pattern exists in `exports.update`; route currently uses `exports.create` |
| `app/db_controllers/registration_v2.controller copy.js` | Dead copy | **REFERENCE ONLY / DO NOT MODIFY** | Finding 24/45 owns removal |

## 6.2 Client

| File | Role | Action | Reason |
| --- | --- | --- | --- |
| `public/assets/js/login.js` | Login form AJAX | **MODIFY** | Add 400 handling; keep 429 handling |
| `public/assets/js/registration-v2.js` | Registration v2 AJAX | **MODIFY** | Add `.fail()` for 400; reuse `displayServerValidation` |
| `public/assets/js/small-scale-company-registration.js` | Tier registration AJAX | **MODIFY** | Add `.fail()` for 400 |
| `public/assets/js/medium-scale-company-registration.js` | Tier registration AJAX | **MODIFY** | Add `.fail()` for 400 |
| `public/assets/js/large-scale-company-registration.js` | Tier registration AJAX | **MODIFY** | Add `.fail()` for 400 |
| `public/assets/js/traders-registration.js` | Tier registration AJAX | **MODIFY** | Add `.fail()` for 400 |
| `public/assets/js/help-and-support-login.js` | Support login AJAX | **REFERENCE ONLY unless validator is wired** | Endpoint has no validation middleware today; no 400 is produced |
| `public/assets/js/help-and-support.js` | Support message AJAX | **REFERENCE ONLY** | Endpoint has no validation middleware today |
| `public/assets/js/help-and-support-registration.js` | Support registration AJAX | **REFERENCE ONLY** | Endpoint has no validation middleware today |
| `public/assets/js/*-registration-validation.js`, `traders-registration-validations.js` | Server-validation display helpers | **REFERENCE ONLY** | Reuse existing helpers; do not duplicate |
| `public/assets/js-min/help-and-support.min.js` | Minified copy | **REFERENCE ONLY** | The page loads the unminified `help-and-support.js`; minified file is commented out |

## 6.3 Tests and documentation

| File | Role | Action | Reason |
| --- | --- | --- | --- |
| `test/login.test.js` | Existing controller contract tests | **MODIFY** | Tests currently assert HTTP 200 for validation failures |
| `test/022-validation-errors-return-http-400.test.js` | New regression test | **ADD** | Pin new behavior and audit pattern |
| `CODE_REVIEW.md` | Findings tracker | **MODIFY** | Add a status note to Finding 22 following existing style |
| `test/007-general-rate-limit.test.js` | Rate-limit client source checks | **REFERENCE ONLY** | It expects `xhr.status === 429` in login client files; keep that branch |

---

# 7. Current Implementation

## 7.1 Login controller

File: `app/db_controllers/login.controller.js`

Current patterns:

```js
const errors = validationResult(req);
if (!errors.isEmpty()) return res.status(200).send({ message: errors.array() });
```

```js
if (!credentials.email || !credentials.password) {
    return res.status(200).send({ message: MESSAGES.invalid });
}
```

```js
if (!ok) return res.status(200).send({ message: MESSAGES.rejected });
```

The comment above `MESSAGES` states that login failure paths must stay HTTP 200 because `login.js` has no error handler. That comment becomes partially obsolete after the client update.

## 7.2 Registration controllers

Example from `app/db_controllers/registration_v2.controller.js`:

```js
const errors = validationResult(req);

try {
    if (!errors.isEmpty()) {
        return res.status(200).send({
            message: errors.array(),
        });
    }
} catch (error) {
    return res.status(400).json({
        error: {
            message: error,
        },
    });
}
```

The same shape appears in all four tier registration controllers and several legacy controllers.

Important: the `try/catch` around a synchronous `validationResult` is copied boilerplate. Do **not** refactor it in this task. Finding 38 owns that cleanup.

## 7.3 Login client

File: `public/assets/js/login.js`

```js
$.ajax({
    url: '/api/post/login-process',
    type: 'POST',
    data: formLogin.serialize(),
    success: function (res) {
        if (res.message === 'found') {
            window.location.replace('/selection');
        } else if (res.message !== 'found') {
            Swal.fire('Error', res.message, 'error');
        } else {
            Swal.fire('Error', 'Please check your email address and password', 'error');
        }
    },
    error: function (xhr) {
        if (xhr && xhr.status === 429) {
            Swal.fire('Too many attempts', 'Please try again later.', 'warning');
        }
    },
});
```

If the backend starts returning 400 for validation errors, jQuery skips `success` and enters `error`, where only 429 is handled. The user would see nothing for an invalid email.

## 7.4 Registration clients

Example from `public/assets/js/registration-v2.js`:

```js
$.ajax({
    url: '/api/v2/post/registration-v2',
    type: 'post',
    data: registrationFormV2.serialize(),
}).done((res) => {
    if (res.message === 'account has been created') { ... }
    if (res.message === 'email already in use') { ... }
    if (res.message === 'must agree in terms and conditions') { ... }
    if (res.message === 'rollback') { ... }
    if (/* unknown message */) {
        displayServerValidation(res.message);
    }
});
```

HTTP 400 skips `.done()` entirely. The same pattern exists in all four tier registration scripts.

## 7.5 Existing tests

`test/login.test.js` currently asserts:

```js
assert.strictEqual(res.statusCode, 200, 'validation failures stay HTTP 200');
```

and similar assertions for the missing-field fallback. Those assertions encode the problem this task is fixing.

---

# 8. Current → Target

## 8.1 Conceptual transformation

### Current

```text
Invalid form input
   ↓
express-validator produces errors
   ↓
Controller returns HTTP 200 with { message: [...] }
   ↓
Browser success handler runs
   ↓
HTTP logs and monitoring count it as a successful request
```

### Target

```text
Invalid form input
   ↓
express-validator produces errors
   ↓
Controller returns HTTP 400 with the SAME { message: [...] } body
   ↓
Browser error/fail handler reads the same message array
   ↓
Inline validation messages are displayed exactly as before
   ↓
HTTP logs and monitoring correctly count a client error
```

## 8.2 Backend before/after

### Current — login

```js
const errors = validationResult(req);
if (!errors.isEmpty()) return res.status(200).send({ message: errors.array() });

const credentials = mapLoginCredentials(req.body);
if (!credentials.email || !credentials.password) {
    return res.status(200).send({ message: MESSAGES.invalid });
}

const { ok, account } = await authService.authenticate(credentials);
if (!ok) return res.status(200).send({ message: MESSAGES.rejected });
```

### Target — login

```js
const errors = validationResult(req);
if (!errors.isEmpty()) return res.status(400).send({ message: errors.array() });

const credentials = mapLoginCredentials(req.body);
if (!credentials.email || !credentials.password) {
    return res.status(400).send({ message: MESSAGES.invalid });
}

const { ok, account } = await authService.authenticate(credentials);
if (!ok) return res.status(200).send({ message: MESSAGES.rejected }); // unchanged
```

### Current — registration controllers

```js
if (!errors.isEmpty()) {
    return res.status(200).send({ message: errors.array() });
}
```

### Target — registration controllers

```js
if (!errors.isEmpty()) {
    return res.status(400).send({ message: errors.array() });
}
```

Use this as the intended pattern. The response body must remain byte-compatible in shape: `{ message: errors.array() }`.

## 8.3 Client before/after

### Current — login client

```js
error: function (xhr) {
    if (xhr && xhr.status === 429) {
        Swal.fire('Too many attempts', 'Please try again later.', 'warning');
    }
},
```

### Target — login client

```js
error: function (xhr) {
    if (xhr && xhr.status === 429) {
        Swal.fire('Too many attempts', 'Please try again later.', 'warning');
        return;
    }

    if (xhr && xhr.status === 400) {
        const message = xhr.responseJSON && xhr.responseJSON.message;
        const text = Array.isArray(message) ? message.map((item) => item.msg || item).join(' ') : message;
        Swal.fire('Error', text || 'Please check your input.', 'error');
        return;
    }

    Swal.fire('Error', 'Please check your email address and password', 'error');
},
```

Adapt the exact presentation to the existing page style. The important behavior is: 400 must surface the validation message; 429 must still work.

### Current — registration client

```js
$.ajax({...}).done((res) => {
    // existing success/error-message handling
});
```

### Target — registration client

```js
$.ajax({...})
    .done((res) => {
        // existing success/error-message handling unchanged
    })
    .fail((xhr) => {
        if (xhr && xhr.status === 400 && xhr.responseJSON && Array.isArray(xhr.responseJSON.message)) {
            displayServerValidation(xhr.responseJSON.message);
            return;
        }

        Swal.fire('Warning', 'Something went wrong. Please contact the administrator.', 'warning');
    });
```

Use the existing `displayServerValidation` helper on each page. Do not create a new cross-page helper in this task; frontend DRY belongs to Finding 39.

---

# 9. Detailed Implementation Plan

## Step 1 — Investigate and record current behavior

- Run the searches in Section 5.
- Confirm which controllers are wired to routes and which routes have validators.
- Confirm which client scripts consume each endpoint.
- Record every test that asserts 200 for validation failure.

Do not edit code before completing this inventory.

## Step 2 — Change the backend validation status codes

For every active controller in Section 6.1 whose validation branch matches:

```js
if (!errors.isEmpty()) {
    return res.status(200).send({ message: errors.array() });
}
```

change only the status code:

```js
if (!errors.isEmpty()) {
    return res.status(400).send({ message: errors.array() });
}
```

For `app/db_controllers/login.controller.js`:

- Change the `!errors.isEmpty()` branch to 400.
- Change the missing-email/password fallback branch to 400.
- Leave the `!ok` authentication-failure branch at 200.
- Leave the success branch at 200.
- Leave the 500 branch at 500.
- Update the contract comment above `MESSAGES` so it no longer claims all non-success login responses stay 200. State that validation/missing-input failures are 400 and authentication failures remain 200 for the current client contract.

Do not change response bodies, message strings, validation rules, status codes for success, or status codes for server errors.

## Step 3 — Update the login browser handler

File: `public/assets/js/login.js`

- Preserve the existing 429 branch.
- Add a 400 branch that reads `xhr.responseJSON.message`.
- Handle both shapes:
    - `message` is an array of express-validator error objects (`{ msg: '...' }`).
    - `message` is a string (missing email/password fallback).
- Display the message with the existing SweetAlert pattern.
- Do not redirect on failure.

If the same login pattern is used by `public/assets/js/help-and-support-login.js`, update it only if you also change the backend branch for that endpoint. That endpoint currently has no validation middleware, so the 400 path is not reachable today. If you update it for future consistency, keep its success behavior unchanged.

## Step 4 — Update the registration browser handlers

Files:

- `public/assets/js/registration-v2.js`
- `public/assets/js/small-scale-company-registration.js`
- `public/assets/js/medium-scale-company-registration.js`
- `public/assets/js/large-scale-company-registration.js`
- `public/assets/js/traders-registration.js`

For each:

- Keep the existing `.done()` handler logic unchanged.
- Add a `.fail()` (or equivalent `error:`) handler.
- On HTTP 400 with `xhr.responseJSON.message` as an array, call the page's existing `displayServerValidation(...)` function.
- On any other failure, show a generic warning using the page's existing SweetAlert style.
- Do not change the endpoint URL, request data, field names, success messages, redirect behavior, media upload behavior, or email-verification behavior.

## Step 5 — Audit the non-validator-backed controllers

The following controllers contain the same validation branch but currently have no validation middleware attached:

- `app/db_controllers/support_messages.controller.js`
- `app/db_controllers/help-and-support.controller.js`
- `app/controllers/help-and-support-login.controller.js`
- `app/controllers/companyDetails.controller.js`
- `app/controllers/largeScaleCompanyRegistration.controller.js`
- `app/controllers/upgrade-to-traders.controller.js`
- `app/controllers/smallScaleCompanyRegistration.controller.js` (`exports.update`)

Change the status from 200 to 400 for consistency. This is safe because the branch is currently unreachable; it also means the correct status is already in place if those routes receive validators later.

Do not add validators. Do not change route wiring. Do not modify the dead `registration_v2.controller copy.js`.

## Step 6 — Update the existing login tests

File: `test/login.test.js`

Update the tests that currently assert HTTP 200 for:

- express-validator validation failure
- missing login fields

They must now assert HTTP 400 while still asserting the same response payload.

Keep these tests at HTTP 200:

- failed authentication (`MESSAGES.rejected`)
- successful login (`MESSAGES.found`)

Update the top-of-file/controller comments that describe the old frozen contract.

## Step 7 — Add regression tests for Finding 22

Add `test/022-validation-errors-return-http-400.test.js`.

Minimum coverage:

1. **Login controller unit test**
    - Validation errors produce HTTP 400.
    - Payload remains `{ message: errors.array() }`.
    - Auth service is not called.
    - Missing email/password fallback produces HTTP 400.
    - Failed authentication remains HTTP 200.
    - Successful login remains HTTP 200 and sets the session.

2. **Registration controller unit tests**
    - For each active tier controller and `registration_v2`, a request with express-validator contexts containing errors returns HTTP 400 and does not touch the database.
    - Payload remains `{ message: errors.array() }`.

    Use the existing fake `req` / `res` pattern from `test/login.test.js` if practical. Do not create a real database fixture for this status-code assertion.

3. **Source audit test**
    - Scan active backend controllers for the old pattern where `errors.isEmpty()` is followed by `res.status(200)`.
    - Allow the known excluded/dead copy:
        - `app/db_controllers/registration_v2.controller copy.js`
    - Fail if any active controller still returns 200 directly from the validation-failure branch.

4. **Client contract test**
    - Assert that the affected AJAX files contain a 400/error/fail path.
    - Assert that `login.js` still contains the 429 check so the existing rate-limit test and behavior remain valid.

Follow the existing source-inspection style used by `test/007-general-rate-limit.test.js` and `test/008-secrets-validation.test.js` if a full HTTP integration test is too heavy.

## Step 8 — Review the final diff

Before declaring completion:

- Confirm every changed status is a validation response, not a success response.
- Confirm no response body changed.
- Confirm no authentication-failure status changed.
- Confirm no validation rules changed.
- Confirm no route wiring changed.
- Confirm client handlers can still process all existing success messages.
- Confirm 429 handling was not lost.
- Confirm no unrelated files were reformatted.

---

# 10. Architecture and Existing Patterns

Follow the existing project patterns:

- Controllers remain responsible for choosing the HTTP response.
- express-validator middleware remains in `app/middleware/validations/`.
- Client AJAX handlers remain in the existing per-page files.
- `displayServerValidation(...)` helpers already exist per registration page; reuse them.
- Source-inspection tests are an established pattern in `test/`.
- Use `node --test` (`npm test`) for verification.

Do not introduce:

- A new validation framework
- A shared validation middleware (Finding 38)
- A shared HTTP response mapper (Finding 43)
- A new client module/bundler
- A new dependency
- A new error-handling middleware (Finding 32)

Do not introduce a new architecture when the existing project pattern is sufficient.

---

# 11. Security Requirements

This finding is primarily HTTP semantics, but the change must not weaken security:

- Do not expose stack traces, SQL errors, database messages, or internal details in 400 responses.
- Keep the existing `500` generic server-error responses unchanged.
- Do not echo passwords, password hashes, session UUIDs, or secrets in validation responses.
- Preserve the existing uniform authentication-failure message. Do not introduce account-enumeration differences.
- Preserve rate limiting. The login and support-login limiters run before validation; do not change middleware order.
- Do not disable or bypass Helmet/CSP or any security middleware.
- Do not add `unsafe-inline` or otherwise weaken CSP to support the client change.
- Test malicious form input:
    - Email containing SQL-like payloads still fails validation or is handled as data.
    - HTML/script payloads in form fields do not become executable in validation error rendering.
    - Oversized input still fails validation and returns 400 without server crash.
- If the login response previously displayed `errors.array()` directly in SweetAlert, verify the new rendering does not treat untrusted validation text as HTML. Prefer text rendering; do not add raw HTML injection.

---

# 12. Backward Compatibility

Preserve all of the following unless this task explicitly changes them:

- Existing endpoint URLs and HTTP methods.
- Existing request field names and serialization.
- Existing validation rules and messages.
- Existing response body shapes:
    - Login validation: `{ message: errors.array() }`
    - Login missing input: `{ message: 'Please enter Username and Password!' }`
    - Login failure: `{ message: 'Please check your email address and password' }`
    - Login success: `{ message: 'found' }`
    - Registration validation: `{ message: errors.array() }`
    - Registration success/error messages already handled by the clients.
- Existing successful registration behavior, including transaction, media upload, verification-code flow, and redirects.
- Existing authentication-failure behavior (HTTP 200).
- Existing rate limiting (`429`) behavior.
- Existing database schema and models.
- Existing session payload.

The only intentional contract change is the HTTP status for validation failures, plus the corresponding client handling.

---

# 13. Testing Strategy

## 13.1 Normal cases

- Valid login redirects to `/selection`.
- Valid support login redirects to `/help-and-support-profile`.
- Valid registration for each tier still creates the account and runs the existing post-success flow.
- Successful responses remain HTTP 200.

## 13.2 Empty / missing input

- Login with empty email → HTTP 400, validation/fallback message displayed.
- Login with empty password → HTTP 400, fallback message displayed.
- Login with email but no password → HTTP 400.
- Registration form missing required fields → HTTP 400 and inline validation messages.
- Registration `terms` not accepted → HTTP 400 and existing message/display behavior.
- Support message endpoint with missing fields → confirm current behavior; no validator is wired, so do not assume a new 400 will appear.

## 13.3 Boundary cases

- Empty string values.
- Whitespace-only values.
- Very long email/input values.
- Special characters and SQL-like payloads.
- Unicode and right-to-left override characters.
- `null` / `undefined` / unexpected types in submitted fields.
- Malformed JSON request bodies (body-parser should still return 400 independently).

## 13.4 Invalid input

- Invalid email format → HTTP 400.
- Password/confirm-password mismatch → HTTP 400.
- Missing required business fields in tier registration → HTTP 400.
- Unknown extra fields → must not affect validation status or reach the database.

## 13.5 Security cases

- SQL injection payload in email → still rejected/handled as data, no database detail in response.
- XSS payload in validation error display → rendered as text, not HTML.
- Authentication failure remains indistinguishable from unknown-account failure.
- Rate limiting still returns 429 when exceeded.
- No password/hash/session data appears in validation responses.

## 13.6 Regression testing

- Run `npm test`.
- Report database-dependent tests that skip separately.
- Confirm `test/007-general-rate-limit.test.js` still passes, especially its client source checks for `xhr.status === 429`.
- Confirm existing `test/login.test.js` tests pass after updating the expected status.
- Confirm no other test asserts the old 200 validation behavior.

## 13.7 Manual browser checks

Use `npm run dev`, then test:

1. Login page: submit invalid email → message appears; valid login → redirects.
2. Login page: exceed rate limit → 429 warning still appears.
3. Registration page: submit incomplete form → inline validation messages appear; valid form → existing success flow.
4. Repeat for each tier registration page that was changed.

---

# 14. Verification / Evidence

The coding agent must provide evidence, not simply state “fixed”.

Required evidence:

1. **Backend grep after changes**

   ```bash
   grep -rn -B2 -A4 "errors.isEmpty()" app/controllers app/db_controllers --include=*.js
   ```

   Show that active validation branches return 400 and that no success/auth-failure branch was accidentally changed.

2. **Targeted test run**

   ```bash
   node --test test/login.test.js test/022-validation-errors-return-http-400.test.js
   ```

3. **Full test suite**

   ```bash
   npm test
   ```

   Report skips separately.

4. **HTTP evidence**

   Start the app with `npm run dev` and demonstrate:

   ```bash
   curl -i -X POST http://localhost:3000/api/post/login-process \
     -H 'Content-Type: application/x-www-form-urlencoded' \
     --data 'loginEmailAddress=not-an-email&loginPassword=x'
   ```

   Expected: `HTTP/1.1 400`, body `{ "message": [ ... ] }`.

   Also demonstrate:

   ```bash
   curl -i -X POST http://localhost:3000/api/post/login-process \
     -H 'Content-Type: application/x-www-form-urlencoded' \
     --data 'loginEmailAddress=unknown@example.com&loginPassword=wrong'
   ```

   Expected: `HTTP/1.1 200`, existing authentication-failure message.

5. **Client evidence**

   Show the diff of each changed client handler proving:
    - 400 is handled.
    - 429 is still handled.
    - Success behavior is unchanged.

6. **Final diff review**

   Inspect `git diff` and confirm no unrelated files, no formatting-only changes, no `.env` changes, and no dead-copy edits.

For security-adjacent verification, search the affected code paths for similar `validationResult` + `status(200)` patterns and report any remaining excluded occurrences with justification.

---

# 15. Do NOT Do

- Do not change success responses from HTTP 200.
- Do not change the authentication-failure response from HTTP 200 to 401 in this task.
- Do not change the generic server-error response from HTTP 500.
- Do not change validation messages, validation rules, `.escape()`, `.trim()`, or field names.
- Do not change the JSON response body shape.
- Do not remove or rewrite the existing `try/catch` boilerplate (Finding 38).
- Do not introduce shared validation middleware (Finding 38).
- Do not introduce shared HTTP response helpers (Finding 43).
- Do not add a global error handler (Finding 32).
- Do not change route wiring or middleware order.
- Do not modify `app/db_controllers/registration_v2.controller copy.js`; it is dead code owned by Finding 24/45.
- Do not delete tests because they fail; update the expectations that intentionally changed.
- Do not suppress or hide errors.
- Do not expose internal errors, stack traces, SQL, passwords, or secrets.
- Do not modify `.env`, `.env.example`, secrets, or deployment configuration.
- Do not change the database schema.
- Do not add dependencies.
- Do not run repo-wide `npm run lint` if it would rewrite unrelated files; use `npx prettier --write <changed-files>` instead.
- Do not rebuild `public/assets/js-min/help-and-support.min.js` unless the loaded page actually uses it (it is currently commented out).

---

# 16. Acceptance Criteria

- [ ] `app/db_controllers/login.controller.js` returns HTTP 400 for express-validator failures.
- [ ] `app/db_controllers/login.controller.js` returns HTTP 400 for the missing-email/password fallback.
- [ ] Login authentication failures still return HTTP 200 with the existing message.
- [ ] Login success still returns HTTP 200 with `{ message: 'found' }`.
- [ ] `app/db_controllers/registration_v2.controller.js` returns HTTP 400 for validation failures.
- [ ] All four Sequelize tier registration controllers return HTTP 400 for validation failures.
- [ ] The audit of other controllers was performed and documented.
- [ ] Active controllers no longer return HTTP 200 directly from a validation-failure branch.
- [ ] The dead copy file was not modified.
- [ ] Response bodies and validation messages are unchanged.
- [ ] `public/assets/js/login.js` handles 400 and still handles 429.
- [ ] Registration client handlers handle 400 and still preserve success behavior.
- [ ] Existing `displayServerValidation` helpers are reused.
- [ ] `test/login.test.js` expectations were updated, not deleted.
- [ ] New regression tests cover login and registration validation status.
- [ ] `npm test` passes, or all failures/skips are explained.
- [ ] Manual browser validation confirms inline validation messages still appear.
- [ ] No unrelated files were modified.
- [ ] Final diff was reviewed.
- [ ] `CODE_REVIEW.md` Finding 22 has a status note describing the verified fix and remaining related work.

---

# 17. Expected Final Report

The coding agent must finish with this structure:

```markdown
# Implementation Report

## Summary

Brief explanation of what was implemented.

## Files Modified

| File | Changes |
|---|---|
| `...` | ... |

## Files Added

| File | Purpose |
|---|---|
| `...` | ... |

## Files Deleted

| File | Reason |
|---|---|
| `...` | ... |

## Files Referenced Only

| File | Why |
|---|---|
| `...` | ... |

## Implementation Details

Explain the important changes, including the status-code policy and client handling.

## Testing

| Test | Result |
|---|---|
| Normal case | PASS/FAIL |
| Empty / missing input | PASS/FAIL |
| Boundary case | PASS/FAIL |
| Security case | PASS/FAIL |
| Regression test | PASS/FAIL |

Report database-dependent skips separately.

## Verification

Explain how the original issue was verified as fixed. Include the grep output summary, targeted test results, full test results, and manual HTTP/browser evidence.

## Remaining Risks

List anything that could not be verified, any legacy controller left unchanged with justification, and any follow-up findings (38, 43, etc.).

## Final Status

PASS / NEEDS REVIEW
```
