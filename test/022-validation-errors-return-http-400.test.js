// Regression tests for docs/tasks/022-Validation-Errors-Return-HTTP-200.md
// (CODE_REVIEW Finding 22 -- validation errors returned HTTP 200).
//
// Run: node --test test/022-validation-errors-return-http-400.test.js
//
// Validation failures must now be HTTP 400 while the JSON body shape stays
// `{ message: errors.array() }`. Authentication failures and successful login
// stay on HTTP 200 (see test/login.test.js for the full login contract).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

require('dotenv').config();

const loginController = require('../app/db_controllers/login.controller.js');
const registrationV2Controller = require('../app/db_controllers/registration_v2.controller.js');
const smallScaleController = require('../app/db_controllers/small-scale-company-registration.controller.js');
const mediumScaleController = require('../app/db_controllers/medium-scale-company-registration.controller.js');
const largeScaleController = require('../app/db_controllers/large-scale-company-registration.controller.js');
const traderScaleController = require('../app/db_controllers/trader-scale-company-registration.controller.js');

// express-validator 7 stores its contexts on the request under this key and
// `validationResult` reads them from there (lib/base.js -> contextsKey).
const EV_CONTEXTS = 'express-validator#contexts';

const FIELD_ERRORS = [
    { type: 'field', msg: 'S: Email Address is required.', path: 'loginEmailAddress' },
    { type: 'field', msg: 'S: Password is required.', path: 'loginPassword' },
];

function fakeReq({ body = {}, errors = FIELD_ERRORS } = {}) {
    return {
        body,
        [EV_CONTEXTS]: errors.map((error) => ({ errors: [error] })),
        session: {},
    };
}

function fakeRes() {
    return {
        statusCode: 200,
        payload: undefined,
        status(code) {
            this.statusCode = code;
            return this;
        },
        send(body) {
            this.payload = body;
            return this;
        },
    };
}

function projectPath(...segments) {
    return path.join(__dirname, '..', ...segments);
}

function readSource(...segments) {
    return fs.readFileSync(projectPath(...segments), 'utf8');
}

// --- Login controller -----------------------------------------------------

test('login: validation errors are HTTP 400 with the unchanged errors body', async () => {
    let called = false;
    const handler = loginController.createLoginHandler({
        authenticate: async () => {
            called = true;
            return { ok: true };
        },
    });

    const res = fakeRes();
    await handler(fakeReq(), res);

    assert.strictEqual(res.statusCode, 400);
    assert.deepStrictEqual(res.payload, { message: FIELD_ERRORS });
    assert.strictEqual(called, false, 'the auth service is never reached');
});

test('login: missing credentials fallback is HTTP 400 with the unchanged message', async () => {
    const handler = loginController.createLoginHandler({ authenticate: async () => ({ ok: true }) });

    for (const body of [{}, { loginEmailAddress: '' }, { loginPassword: '' }, { loginPassword: 'x' }]) {
        const res = fakeRes();
        await handler(fakeReq({ body, errors: [] }), res);

        assert.strictEqual(res.statusCode, 400);
        assert.deepStrictEqual(res.payload, { message: 'Please enter Username and Password!' });
    }
});

test('login: failed authentication stays HTTP 200 (auth failure is not validation)', async () => {
    const handler = loginController.createLoginHandler({ authenticate: async () => ({ ok: false }) });
    const res = fakeRes();

    await handler(fakeReq({ body: { loginEmailAddress: 'a@b.com', loginPassword: 'wrong' }, errors: [] }), res);

    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.payload, { message: 'Please check your email address and password' });
});

test('login: success stays HTTP 200 and sets the session', async () => {
    const account = {
        uuid: '11111111-2222-3333-4444-555555555555',
        email_or_social_media: 'a@b.com',
        type: 2,
        first_name: 'A',
        last_name: 'B',
        country: 'PH',
        state_or_province: 'Metro Manila',
    };
    const handler = loginController.createLoginHandler({ authenticate: async () => ({ ok: true, account }) });
    const req = fakeReq({ body: { loginEmailAddress: 'a@b.com', loginPassword: 'pw' }, errors: [] });
    const res = fakeRes();

    await handler(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(res.payload, { message: 'found' });
    assert.ok(req.session.user, 'the session is populated');
});

// --- Registration controllers --------------------------------------------

const REGISTRATION_CONTROLLERS = [
    ['registration_v2', registrationV2Controller],
    ['small-scale-company-registration', smallScaleController],
    ['medium-scale-company-registration', mediumScaleController],
    ['large-scale-company-registration', largeScaleController],
    ['trader-scale-company-registration', traderScaleController],
];

for (const [name, controller] of REGISTRATION_CONTROLLERS) {
    test(`${name}: validation errors are HTTP 400 with the unchanged errors body`, async () => {
        assert.strictEqual(typeof controller.create, 'function', 'controller is wired');

        const res = fakeRes();
        await controller.create(fakeReq(), res);

        assert.strictEqual(res.statusCode, 400);
        assert.deepStrictEqual(res.payload, { message: FIELD_ERRORS });
    });
}

// --- Source audit: no active controller keeps the old status -------------

test('no active controller returns HTTP 200 directly from a validation branch', () => {
    // Matches both `if (!errors.isEmpty()) { return res.status(200)...` and the
    // single-line login form. The dead copy is excluded (Finding 24/45).
    const OLD_PATTERN = /if \(!errors\.isEmpty\(\)\)\s*\{?\s*return res\.status\(200\)/;
    const EXCLUDED = new Set(['registration_v2.controller copy.js']);

    const offenders = [];
    for (const dir of ['app/controllers', 'app/db_controllers']) {
        for (const file of fs.readdirSync(projectPath(dir))) {
            if (!file.endsWith('.js') || EXCLUDED.has(file)) continue;

            const source = readSource(dir, file);
            if (OLD_PATTERN.test(source)) offenders.push(`${dir}/${file}`);
        }
    }

    assert.deepStrictEqual(offenders, [], 'validation branches must return HTTP 400');
});

// --- Client contract: 400 is handled, 429 is preserved -------------------

test('login client handles HTTP 400 and still handles HTTP 429', () => {
    const source = readSource('public', 'assets', 'js', 'login.js');

    assert.match(source, /xhr\.status\s*===\s*429/, '429 handling is preserved');
    assert.match(source, /xhr\.status\s*===\s*400/, '400 handling was added');
    assert.match(source, /responseJSON/, 'the validation body is read from the response');
});

test('registration clients handle HTTP 400 through the existing display helper', () => {
    const clients = [
        'registration-v2.js',
        'small-scale-company-registration.js',
        'medium-scale-company-registration.js',
        'large-scale-company-registration.js',
        'traders-registration.js',
    ];

    for (const client of clients) {
        const source = readSource('public', 'assets', 'js', client);

        assert.match(source, /\.fail\(/, `${client} has a failure handler`);
        assert.match(source, /xhr\.status\s*===\s*400/, `${client} checks for 400`);
        assert.match(source, /displayServerValidation\(/, `${client} reuses the existing display helper`);
    }
});
