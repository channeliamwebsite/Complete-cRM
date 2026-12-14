<?php
/**
 * ShePower 2027 — registration app: Mega Summit (Kochi) at /register/ and Roadshows (TVM, CLT, TCR) at /roadshow/
 *
 * Install: Code Snippets → Add New → PHP, paste this whole file, "Run everywhere", Activate.
 * It renders only on the pages with slugs "register" (Mega Summit) and "roadshow" (Roadshows); the header/footer stay.
 * Each registration carries an explicit eventCode (SP27-KOCHI, SP27-TVM, SP27-CLT, SP27-TCR); the two pages never share categories.
 *
 * Preview mode: while SHEPOWER_REG_LIVE is false nothing is sent anywhere and the final step shows a preview
 * confirmation. Live mode posts to the route below, which relays the form to the CRM from this server.
 *
 * Live setup (wp-config.php, above "That's all, stop editing!"; never in this snippet or the browser):
 *   define('SHEPOWER_CRM_URL', 'https://sfgsbrosygvfffqxrloo.supabase.co/functions/v1/shepower-registration');
 *   define('SHEPOWER_CRM_SECRET', 'same value as the WEBSITE_WEBHOOK_SECRET Supabase secret');
 *   define('SHEPOWER_REG_LIVE', true);   // only after test registrations are verified in the CRM
 * No secrets live in this file.
 */
if (!defined('ABSPATH')) exit;

if (!defined('SHEPOWER_REG_LIVE')) define('SHEPOWER_REG_LIVE', false);

function shepower_reg_is_page(): bool {
    return is_page(['register', 'roadshow']);
}

add_action('wp_enqueue_scripts', function () {
    if (!shepower_reg_is_page()) return;
    wp_register_style('shepower-reg', false, [], '1.2.0');
    wp_enqueue_style('shepower-reg');
    wp_add_inline_style('shepower-reg', shepower_reg_css());
    wp_register_script('shepower-reg', false, [], '1.2.0', true);
    wp_enqueue_script('shepower-reg');
    wp_add_inline_script('shepower-reg', 'window.SPREG=' . wp_json_encode([
        'live'     => (bool) SHEPOWER_REG_LIVE,
        'mode'     => is_page('roadshow') ? 'roadshow' : 'summit',
        // No REST nonce: cached pages would carry expired nonces, and this public form needs none.
        'endpoint' => esc_url_raw(rest_url('shepower/v1/register')),
    ]) . ';' . shepower_reg_js());
});

// Replace the page content with the app; the page itself keeps the theme header/footer.
add_filter('the_content', function ($content) {
    if (!shepower_reg_is_page() || !in_the_loop() || !is_main_query()) return $content;
    return shepower_reg_html();
}, 20);

// ---------------------------------------------------------------- server-side relay to the CRM
// The browser never talks to Supabase. This route checks the request, re-derives the event from the form,
// and signs the body with HMAC (secret from wp-config.php) for the shepower-registration Edge Function.
add_action('rest_api_init', function () {
    register_rest_route('shepower/v1', '/register', [
        'methods'             => 'POST',
        'callback'            => 'shepower_reg_submit',
        'permission_callback' => '__return_true', // public form; every check is inside the callback
    ]);
});

function shepower_reg_forms(): array {
    // form => [channel, page slug, event code]. The browser's event code must match; it is never trusted alone.
    return [
        'delegate' => ['summit', 'register', 'SP27-KOCHI'],
        'speaker'  => ['summit', 'register', 'SP27-KOCHI'],
        'media'    => ['summit', 'register', 'SP27-KOCHI'],
        'student'  => ['summit', 'register', 'SP27-KOCHI'],
        'tvm'      => ['roadshow', 'roadshow', 'SP27-TVM'],
        'calicut'  => ['roadshow', 'roadshow', 'SP27-CLT'],
        'thrissur' => ['roadshow', 'roadshow', 'SP27-TCR'],
    ];
}

function shepower_reg_reply(array $body, int $status): WP_REST_Response {
    $res = new WP_REST_Response($body, $status);
    $res->header('Cache-Control', 'no-store');
    return $res;
}

function shepower_reg_text($v, int $max): string {
    return is_scalar($v) ? mb_substr(trim(sanitize_textarea_field((string) $v)), 0, $max) : '';
}

function shepower_reg_submit(WP_REST_Request $req): WP_REST_Response {
    if (!SHEPOWER_REG_LIVE) return shepower_reg_reply(['message' => 'Registrations are not open yet.'], 503);
    if (!defined('SHEPOWER_CRM_URL') || !defined('SHEPOWER_CRM_SECRET') || !SHEPOWER_CRM_URL || strlen((string) SHEPOWER_CRM_SECRET) < 32) {
        return shepower_reg_reply(['message' => 'Registration is temporarily unavailable. Please try again later.'], 503);
    }

    // Same-site only: the form posts from shepower.in pages.
    $site   = wp_parse_url(home_url(), PHP_URL_HOST);
    $origin = $_SERVER['HTTP_ORIGIN'] ?? ($_SERVER['HTTP_REFERER'] ?? '');
    if (!$origin || wp_parse_url($origin, PHP_URL_HOST) !== $site) {
        return shepower_reg_reply(['message' => 'Please submit the form from the ShePower website.'], 403);
    }

    // Per-IP limit: 10 submissions per 10 minutes (Cloudflare passes the visitor IP in CF-Connecting-IP).
    $ip  = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? ($_SERVER['REMOTE_ADDR'] ?? '');
    $key = 'spreg_rl_' . md5($ip);
    $hits = (int) get_transient($key);
    if ($hits >= 10) return shepower_reg_reply(['message' => 'Too many attempts. Please wait a few minutes and try again.'], 429);
    set_transient($key, $hits + 1, 10 * MINUTE_IN_SECONDS);

    if ((string) $req->get_param('website') !== '') return shepower_reg_reply(['message' => 'Submission rejected.'], 400); // honeypot

    $raw = $req->get_param('payload');
    if (!is_string($raw) || strlen($raw) > 65536) return shepower_reg_reply(['message' => 'Invalid submission.'], 400);
    $p = json_decode($raw, true);
    if (!is_array($p)) return shepower_reg_reply(['message' => 'Invalid submission.'], 400);

    $form  = strtolower(shepower_reg_text($p['category'] ?? '', 20));
    $forms = shepower_reg_forms();
    if (!isset($forms[$form])) return shepower_reg_reply(['message' => 'Unknown registration form.'], 400);
    [$channel, $page, $event] = $forms[$form];

    $ref_path = trim((string) wp_parse_url($_SERVER['HTTP_REFERER'] ?? '', PHP_URL_PATH), '/');
    if ($ref_path !== '' && $ref_path !== $page) return shepower_reg_reply(['message' => 'This form belongs to another page.'], 400);
    if (strtoupper(shepower_reg_text($p['eventCode'] ?? '', 20)) !== $event || ($p['registrationType'] ?? '') !== $channel) {
        return shepower_reg_reply(['message' => 'This form does not belong to that event.'], 400);
    }
    if (($p['consent'] ?? false) !== true) return shepower_reg_reply(['message' => 'Please confirm the consent box.'], 400);
    $sub = (string) ($p['submissionId'] ?? '');
    if (!preg_match('/^[A-Za-z0-9_-]{8,100}$/', $sub)) return shepower_reg_reply(['message' => 'Invalid submission.'], 400);

    $out = ['channel' => $channel, 'form' => $form, 'eventCode' => $event, 'submissionId' => $sub, 'consent' => true];
    $limits = ['fullName' => 120, 'phone' => 20, 'organization' => 160, 'designation' => 120, 'profile' => 2000,
               'experience' => 2000, 'institution' => 160, 'coordinator' => 120, 'studentCount' => 3];
    foreach ($limits as $k => $max) if (isset($p[$k])) $out[$k] = shepower_reg_text($p[$k], $max);
    if (isset($p['email'])) $out['email'] = sanitize_email((string) $p['email']);
    if (isset($p['profileUrl'])) $out['profileUrl'] = esc_url_raw(shepower_reg_text($p['profileUrl'], 500), ['https']);
    if ($form === 'student' && is_array($p['students'] ?? null)) {
        $out['students'] = [];
        foreach (array_slice($p['students'], 0, 100) as $s) {
            if (!is_array($s)) continue;
            $out['students'][] = ['name' => shepower_reg_text($s['name'] ?? '', 120), 'email' => sanitize_email((string) ($s['email'] ?? '')),
                                  'phone' => shepower_reg_text($s['phone'] ?? '', 20)];
        }
    }

    // Media document: checked here by content type, and again by its bytes in the Edge Function.
    $body = ['payload' => $out];
    $file = $req->get_file_params()['mediaId'] ?? null;
    if ($form === 'media') {
        if (!$file || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'])) {
            return shepower_reg_reply(['message' => 'Upload your media ID or a supporting document.'], 400);
        }
        if ($file['size'] > 5 * 1024 * 1024) return shepower_reg_reply(['message' => 'The document must be under 5 MB.'], 400);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
        if (!in_array($mime, ['application/pdf', 'image/jpeg', 'image/png'], true)) {
            return shepower_reg_reply(['message' => 'The document must be a PDF, JPG or PNG.'], 400);
        }
        $body['document'] = ['name' => sanitize_file_name($file['name']), 'type' => $mime, 'data' => base64_encode((string) file_get_contents($file['tmp_name']))];
    } elseif ($file) {
        return shepower_reg_reply(['message' => 'A document is only accepted with the Media form.'], 400);
    }

    $json = wp_json_encode($body);
    $ts   = (string) time();
    $res  = wp_remote_post(SHEPOWER_CRM_URL, [
        'timeout'     => 30,
        'headers'     => [
            'Content-Type'           => 'application/json',
            'X-Channeliam-Timestamp' => $ts,
            'X-Channeliam-Signature' => hash_hmac('sha256', $ts . '.' . $json, (string) SHEPOWER_CRM_SECRET),
        ],
        'body'        => $json,
        'data_format' => 'body',
    ]);
    if (is_wp_error($res)) {
        error_log('ShePower registration relay: ' . $res->get_error_message());
        return shepower_reg_reply(['message' => 'We could not reach the registration system.'], 502);
    }
    $status = (int) wp_remote_retrieve_response_code($res);
    $j = json_decode((string) wp_remote_retrieve_body($res), true);
    if (!is_array($j)) $j = [];
    if ($status === 200 || $status === 201) {
        $keep = ['kind', 'registrationNumber', 'duplicate', 'registrationStatus', 'paymentStatus', 'approvalStatus',
                 'students', 'amountDue', 'payment', 'paymentNote', 'documentNote'];
        return shepower_reg_reply(array_intersect_key($j, array_flip($keep)), $status);
    }
    if (in_array($status, [400, 404, 409], true) && isset($j['error']) && is_string($j['error'])) {
        return shepower_reg_reply(['message' => $j['error']], $status === 404 ? 503 : $status);
    }
    error_log('ShePower registration relay: CRM answered ' . $status);
    return shepower_reg_reply(['message' => 'The registration system is busy.'], $status === 429 ? 429 : 502);
}

