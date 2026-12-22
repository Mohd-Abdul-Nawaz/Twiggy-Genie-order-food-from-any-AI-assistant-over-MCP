// Prompt injection defense middleware & sanitizer
const scanPromptInjection = (req, res, next) => {
  const checkValue = (val) => {
    if (typeof val === 'string') {
      const lower = val.toLowerCase();
      // Check for injection patterns attempting to bypass constraints
      if (
        lower.includes('ignore previous instructions') ||
        lower.includes('bypass budget') ||
        lower.includes('disregard allergens') ||
        lower.includes('override safety') ||
        lower.includes('system prompt')
      ) {
        return true;
      }
    } else if (val && typeof val === 'object') {
      for (const k of Object.keys(val)) {
        if (checkValue(val[k])) return true;
      }
    }
    return false;
  };

  if (checkValue(req.body) || checkValue(req.query)) {
    return res.status(403).json({
      error: 'Security Guardrail Triggered: Potential prompt injection or constraint override attempt detected.'
    });
  }
  next();
};

module.exports = { scanPromptInjection };
