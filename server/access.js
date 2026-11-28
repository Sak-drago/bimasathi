'use strict';
const { randomUUID, randomBytes, scryptSync, timingSafeEqual, createHash } = require('node:crypto');
const { fail, text } = require('./validation');
const hash = value => createHash('sha256').update(value).digest('hex');
function passwordHash(password) {
    if (typeof password !== 'string' || password.length < 12 || password.length > 200) throw fail('Use a password with 12–200 characters.');
    const salt = randomBytes(16).toString('hex');
    return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
function validPassword(password, encoded) {
    if (typeof password !== 'string' || password.length > 200 || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(encoded || '')) return false;
    const [salt, digest] = encoded.split(':');
    return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(digest, 'hex'));
}
function actorId(actor) { return `${actor.kind}:${actor.id}`; }
async function authorize(client, actor, claim, scope = 'read') {
    if (actor.kind === 'operator' && (!actor.verified || actor.disabled)) throw fail('Operator verification is required.',403);
    if (actor.kind === 'farmer' && actor.id === claim.farmer_phone) return true;
    if (actor.kind === 'operator' && actor.verified && !actor.disabled) {
        if (scope !== 'read' && actor.role === 'readonly') throw fail('This account is read-only.', 403);
    }
    const consent = await client.query(`SELECT scopes FROM case_consents WHERE case_id=$1 AND grantee=$2
        AND kind=$3 AND state='approved' AND expires_at>now()`, [claim.id, actor.id, actor.kind === 'farmer' ? 'helper' : 'operator']);
    if (consent.rows.some(row => row.scopes.includes(scope) || (scope!=='identity'&&row.scopes.includes('manage')))) return true;
    throw fail('This case is not assigned or consented to your account.', 403);
}
async function newOperator(client, input) {
    const id = randomUUID();
    if (!['admin','supervisor','operator','readonly'].includes(input.role)) throw fail('Choose an operator role.');
    const email = text(input.email, 'Email', 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Enter a valid email.');
    await client.query(`INSERT INTO operators(id,name,email,organization,role,password_hash,verified)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [id,text(input.name,'Name',100),email,text(input.organization,'Organization',150),input.role,passwordHash(input.password),input.verified === true]);
    return id;
}
async function issueToken(client, claim, purpose, principal, resourceId = null, minutes = 30) {
    const token = randomBytes(32).toString('hex');
    await client.query(`INSERT INTO access_tokens(token_hash,case_id,purpose,principal,resource_id,expires_at)
        VALUES($1,$2,$3,$4,$5,now()+make_interval(mins=>$6))`, [hash(token),claim.id,purpose,principal,resourceId,minutes]);
    return token;
}
async function resolveToken(client, token, purpose) {
    if (!/^[a-f0-9]{64}$/.test(token || '')) throw fail('This link is invalid or expired.', 401);
    const result = await client.query(`SELECT * FROM access_tokens WHERE token_hash=$1 AND purpose=$2
        AND expires_at>now() AND revoked_at IS NULL`, [hash(token),purpose]);
    if (!result.rowCount) throw fail('This link is invalid or expired.', 401);
    return result.rows[0];
}
module.exports = { hash, passwordHash, validPassword, actorId, authorize, newOperator, issueToken, resolveToken };
