'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');

function createDatabase(connectionString) {
    const pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 5000 });
    pool.on('error', error => console.error('Database connection error:', error.code || error.name));
    return pool;
}

async function migrate(pool) {
    const sql = await fs.readFile(path.join(__dirname, 'schema.sql'), 'utf8');
    await pool.query(sql);
    await pool.query(await fs.readFile(path.join(__dirname, 'workspace-schema.sql'), 'utf8'));
    await pool.query(await fs.readFile(path.join(__dirname, 'ai-schema.sql'), 'utf8'));
    await pool.query(await fs.readFile(path.join(__dirname, 'voice-desk-schema.sql'), 'utf8'));
    await pool.query(await fs.readFile(path.join(__dirname, 'web-case-schema.sql'), 'utf8'));
    await pool.query(await fs.readFile(path.join(__dirname, 'claim-form-schema.sql'), 'utf8'));
}

async function transaction(pool, operation) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await operation(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

async function claimJob(pool, table) {
    if (!['inbox', 'outbox'].includes(table)) throw new Error('Unknown queue');
    const result = await pool.query(`
        UPDATE ${table} SET status='processing', locked_at=now(), attempts=attempts+1
        WHERE id=(SELECT id FROM ${table}
          WHERE (status='pending' AND available_at<=now())
             OR (status='processing' AND locked_at<now()-interval '5 minutes')
          ORDER BY created_at, id FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING *`);
    return result.rows[0];
}

async function failJob(pool, table, job, code) {
    if (!['inbox', 'outbox'].includes(table)) throw new Error('Unknown queue');
    const delay = Math.min(300, 5 * 2 ** job.attempts);
    await pool.query(`UPDATE ${table} SET status=$2, error_code=$3,
        available_at=now()+make_interval(secs=>$4), locked_at=NULL WHERE id=$1`,
    [job.id, job.attempts >= 5 ? 'failed' : 'pending', String(code).slice(0, 80), delay]);
}

module.exports = { createDatabase, migrate, transaction, claimJob, failJob };
