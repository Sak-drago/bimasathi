'use strict';
// One place that says which optional integrations have their keys set.
// The app runs fully without any of them; each one only switches on an extra feature.
// Only booleans and env var NAMES leave this module, never key values.

function integrationStatus(config) {
    const sarvam = Boolean(config.sarvamKey?.trim());
    return [
        { id: 'voiceInput', label: 'Voice input (speech to text)', enabled: sarvam && config.voiceEnabled === true,
            needs: ['SARVAM_API_KEY', 'VOICE_ENABLED=true'] },
        { id: 'voiceOutput', label: 'Spoken replies (text to speech)', enabled: sarvam && config.speechOutputEnabled === true,
            needs: ['SARVAM_API_KEY', 'SPEECH_OUTPUT_ENABLED=true'] },
        { id: 'ai', label: 'AI understanding and translation', enabled: sarvam && config.aiEnabled === true,
            needs: ['SARVAM_API_KEY', 'AI_ENABLED=true'] },
        { id: 'whatsapp', label: 'WhatsApp messages', enabled: Boolean(
            config.metaToken?.trim() && config.phoneId?.trim() && config.appSecret?.trim() &&
            config.verifyToken?.trim() && config.sendEnabled === true),
            needs: ['META_ACCESS_TOKEN', 'META_PHONE_NUMBER_ID', 'META_APP_SECRET', 'META_VERIFY_TOKEN', 'WHATSAPP_SEND_ENABLED=true'] },
    ];
}

// A clean, public 503 for a feature whose key is not set.
function keyNotSet(feature, needs) {
    const error = new Error(`${feature} is off: key not set (${needs.join(', ')}). The rest of the app still works.`);
    return Object.assign(error, { status: 503, public: true, code: 'KEY_NOT_SET' });
}

module.exports = { integrationStatus, keyNotSet };
