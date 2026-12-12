<?php
/**
 * Channeliam CRM bridge — ShePower "Delegate Registration" form → CRM (Supabase Edge Function).
 *
 * Install as a PHP snippet in the Code Snippets plugin ("Run everywhere"). Does not change the
 * page design or the form; it only forwards submissions server-side. Never blocks the form:
 * if the CRM is unreachable the visitor still sees the normal success message and the error is logged.
 *
 * Required in wp-config.php (never in this snippet, never in the browser):
 *   define('CHANNELIAM_CRM_URL', 'https://<project-ref>.supabase.co/functions/v1/website-registration');
 *   define('CHANNELIAM_WEBHOOK_SECRET', '<same value as Edge Function secret WEBSITE_WEBHOOK_SECRET>');
 *   define('CHANNELIAM_EVENT_CODE', 'SP27');            // CRM event code (Events page)
 *   define('CHANNELIAM_RELAY_KEY', '<long random>');    // only for route B below
 *
 * Two ways to hook the form (use whichever fires for the Elementor atomic form):
 *   A. Automatic: Elementor Pro's form hook (elementor_pro/forms/new_record).
 *   B. Elementor form action "Webhook" → https://shepower.in/wp-json/channeliam/v1/elementor-relay?key=<CHANNELIAM_RELAY_KEY>
 *      (the relay signs and forwards server-side, so the CRM secret never leaves the server).
 * Only the Delegate form is sent. Partnership inquiries are not sent (no CRM lead endpoint yet).
 */

if (!defined('ABSPATH')) exit;

const CHANNELIAM_DELEGATE_FORM_NAME = 'She Power 2027 - Delegate Registration';

/** Picks a value from Elementor fields by trying likely keys (field ids, labels or names). */
function channeliam_pick(array $fields, array $needles): string {
    foreach ($fields as $key => $value) {
        $k = strtolower((string) $key);
        foreach ($needles as $n) {
            if (strpos($k, $n) !== false) {
                return trim(is_array($value) ? (string) ($value['value'] ?? implode(', ', $value)) : (string) $value);
            }
        }
    }
    return '';
}

/** Maps form fields to the CRM payload. Price/status are decided by the CRM, never sent. */
function channeliam_build_payload(array $fields): array {
    return [
        'eventCode'     => defined('CHANNELIAM_EVENT_CODE') ? CHANNELIAM_EVENT_CODE : 'SP27',
        'fullName'      => channeliam_pick($fields, ['name']),
        'email'         => channeliam_pick($fields, ['email']),
        'phone'         => channeliam_pick($fields, ['phone', 'mobile', 'tel']),
        'company'       => channeliam_pick($fields, ['org', 'company', 'venture']),
        'category'      => 'Delegate',
        'ticketType'    => 'Delegate Pass',
        'interestTrack' => channeliam_pick($fields, ['track']),   // kept for future CRM use
        'notes'         => channeliam_pick($fields, ['note', 'message']),
        'consent'       => true,
        'submissionId'  => 'wp-' . wp_generate_uuid4(),         // idempotency key for retries
    ];
}

/** Signs (HMAC-SHA256 over "timestamp.body") and posts to the CRM; one retry on network error. */
function channeliam_send(array $payload): ?array {
    if (!defined('CHANNELIAM_CRM_URL') || !defined('CHANNELIAM_WEBHOOK_SECRET')) {
        error_log('[channeliam] CRM bridge not configured (wp-config constants missing).');
        return null;
    }
    $body = wp_json_encode($payload);
    for ($attempt = 1; $attempt <= 2; $attempt++) {
        $ts  = (string) time();
        $sig = hash_hmac('sha256', $ts . '.' . $body, CHANNELIAM_WEBHOOK_SECRET);
        $res = wp_remote_post(CHANNELIAM_CRM_URL, [
            'timeout' => 15,
            'headers' => [
                'Content-Type'           => 'application/json',
                'X-Channeliam-Timestamp' => $ts,
                'X-Channeliam-Signature' => $sig,
            ],
            'body' => $body,
        ]);
        if (is_wp_error($res)) {
            error_log('[channeliam] CRM request failed (attempt ' . $attempt . '): ' . $res->get_error_message());
            continue; // same submissionId → the CRM will not create a duplicate
        }
        $code = wp_remote_retrieve_response_code($res);
        $data = json_decode(wp_remote_retrieve_body($res), true);
        if ($code >= 400) error_log('[channeliam] CRM rejected submission: HTTP ' . $code . ' ' . ($data['error'] ?? ''));
        return is_array($data) ? $data : null;
    }
    return null;
}

// ---- A. Elementor Pro form hook ------------------------------------------------------------
add_action('elementor_pro/forms/new_record', function ($record) {
    if (!is_object($record) || $record->get_form_settings('form_name') !== CHANNELIAM_DELEGATE_FORM_NAME) return;
    $fields = [];
    foreach ((array) $record->get('fields') as $id => $f) $fields[$id] = $f['value'] ?? '';
    channeliam_send(channeliam_build_payload($fields));
}, 10, 1);

// ---- B. Relay for Elementor's "Webhook" action ----------------------------------------------
add_action('rest_api_init', function () {
    register_rest_route('channeliam/v1', '/elementor-relay', [
        'methods'             => 'POST',
        'permission_callback' => function (WP_REST_Request $req) {
            return defined('CHANNELIAM_RELAY_KEY') && strlen(CHANNELIAM_RELAY_KEY) >= 24
                && hash_equals(CHANNELIAM_RELAY_KEY, (string) $req->get_param('key'));
        },
        'callback' => function (WP_REST_Request $req) {
            $params = $req->get_json_params() ?: $req->get_body_params();
            $fields = isset($params['fields']) && is_array($params['fields']) ? $params['fields'] : (array) $params;
            $formName = (string) ($params['form']['name'] ?? $params['form_name'] ?? CHANNELIAM_DELEGATE_FORM_NAME);
            if ($formName !== CHANNELIAM_DELEGATE_FORM_NAME) return new WP_REST_Response(['skipped' => true], 200);
            $result = channeliam_send(channeliam_build_payload($fields));
            return new WP_REST_Response(['forwarded' => (bool) $result], 200);
        },
    ]);
});
