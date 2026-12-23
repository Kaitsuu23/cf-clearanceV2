import { Router } from 'express';
import { getHealth } from '../controllers/healthController.js';
import {
  handleFetch,
  handleInvalidateSession,
  handleSource,
  handleStatus,
  handleWafSession,
} from '../controllers/bypassController.js';
import {
  handleTurnstileMin,
  handleTurnstileMax,
} from '../controllers/turnstileController.js';
import {
  validateBypassFetch,
  validateBypassRequest,
  validateTurnstile,
  validateTurnstileMin,
} from '../utils/validator.js';
import { bypassRateLimiter } from '../middlewares/rateLimiter.js';

const router = Router();

// WAF bypass — rate limit ketat (spawn browser)
router.post('/waf-session',    bypassRateLimiter, validateBypassRequest,  handleWafSession);
router.post('/source',         bypassRateLimiter, validateBypassRequest,  handleSource);

// Turnstile solver — rate limit ketat (spawn browser)
router.post('/turnstile/min',  bypassRateLimiter, validateTurnstileMin,   handleTurnstileMin);
router.post('/turnstile/max',  bypassRateLimiter, validateTurnstile,      handleTurnstileMax);

// undici fetch — rate limit umum (ringan)
router.post('/fetch',          validateBypassFetch,   handleFetch);
router.delete('/session',      validateBypassRequest, handleInvalidateSession);
router.get('/status',          handleStatus);
router.get('/health',          getHealth);

export default router;
