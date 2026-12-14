<?php
/**
 * ShePower 2027 — registration app: Mega Summit (Kochi) at /register/ and Roadshows (TVM, CLT, TCR) at /roadshow/
 * Version 1.3.0
 *
 * Install: Code Snippets → edit the existing "ShePower 2027 Registration App" snippet, replace all code, Save, keep it active
 * ("Run everywhere"). Do not create a second copy. It renders only on the pages with slugs "register" (Mega Summit)
 * and "roadshow" (Roadshows); the header/footer stay.
 *
 * Preview mode: while SHEPOWER_REG_LIVE is false nothing is sent anywhere and the final step shows a preview
 * confirmation. Live mode posts to the routes below, which relay the form (and the payment verification) to the CRM
 * from this server. The browser never talks to Supabase and never sees a secret.
 *
 * Configuration — wp-config.php, above "That's all, stop editing!". Never in this snippet, never in the browser:
 *   define('SHEPOWER_CRM_SECRET', '<same value as the WEBSITE_WEBHOOK_SECRET Supabase secret, 32+ characters>');
 *   define('SHEPOWER_REG_LIVE', true);
 * Optional:
 *   define('SHEPOWER_SUMMIT_EVENT', 'SP27-TEST');   // Mega Summit event code; default SP27-KOCHI. Must match the
 *                                                     // CRM's private.shepower_event_map override (see migration).
 *   define('SHEPOWER_CRM_URL', 'https://sfgsbrosygvfffqxrloo.supabase.co/functions/v1/shepower-registration');
 * After changing wp-config.php: LiteSpeed Cache → Purge All, so pages carry the new live flag.
 */
if (!defined('ABSPATH')) exit;

if (!defined('SHEPOWER_REG_LIVE')) define('SHEPOWER_REG_LIVE', false);
if (!defined('SHEPOWER_CRM_URL')) define('SHEPOWER_CRM_URL', 'https://sfgsbrosygvfffqxrloo.supabase.co/functions/v1/shepower-registration');
if (!defined('SHEPOWER_SUMMIT_EVENT')) define('SHEPOWER_SUMMIT_EVENT', 'SP27-KOCHI');

function shepower_reg_is_page(): bool {
    return is_page(['register', 'roadshow']);
}

add_action('wp_enqueue_scripts', function () {
    if (!shepower_reg_is_page()) return;
    wp_register_style('shepower-reg', false, [], '1.3.0');
    wp_enqueue_style('shepower-reg');
    wp_add_inline_style('shepower-reg', shepower_reg_css());
    wp_register_script('shepower-reg', false, [], '1.3.0', true);
    wp_enqueue_script('shepower-reg');
    $events = [];
    foreach (shepower_reg_forms() as $form => $map) $events[$form] = $map[2];
    wp_add_inline_script('shepower-reg', 'window.SPREG=' . wp_json_encode([
        'live'     => (bool) SHEPOWER_REG_LIVE,
        'mode'     => is_page('roadshow') ? 'roadshow' : 'summit',
        // No REST nonce: cached pages would carry expired nonces, and this public form needs none.
        'endpoint' => esc_url_raw(rest_url('shepower/v1/register')),
        'verify'   => esc_url_raw(rest_url('shepower/v1/verify-payment')),
        'events'   => $events,
    ]) . ';' . shepower_reg_js());
});

// Replace the page content with the app; the page itself keeps the theme header/footer.
add_filter('the_content', function ($content) {
    if (!shepower_reg_is_page() || !in_the_loop() || !is_main_query()) return $content;
    return shepower_reg_html();
}, 20);

// ---------------------------------------------------------------- server-side relay to the CRM
// The browser never talks to Supabase. These routes check the request, re-derive the event from the form,
// and sign the body with HMAC (secret from wp-config.php) for the shepower-registration Edge Function.
add_action('rest_api_init', function () {
    register_rest_route('shepower/v1', '/register', [
        'methods'             => 'POST',
        'callback'            => 'shepower_reg_submit',
        'permission_callback' => '__return_true', // public form; every check is inside the callback
    ]);
    register_rest_route('shepower/v1', '/verify-payment', [
        'methods'             => 'POST',
        'callback'            => 'shepower_reg_verify',
        'permission_callback' => '__return_true', // Razorpay signature is verified by the razorpay-verify Edge Function
    ]);
});

function shepower_reg_forms(): array {
    // form => [channel, page slug, event code]. The browser's event code must match; it is never trusted alone.
    $summit = strtoupper((string) SHEPOWER_SUMMIT_EVENT);
    return [
        'delegate' => ['summit', 'register', $summit],
        'speaker'  => ['summit', 'register', $summit],
        'media'    => ['summit', 'register', $summit],
        'student'  => ['summit', 'register', $summit],
        'tvm'      => ['roadshow', 'roadshow', 'SP27-TVM'],
        'calicut'  => ['roadshow', 'roadshow', 'SP27-CLT'],
        'thrissur' => ['roadshow', 'roadshow', 'SP27-TCR'],
    ];
}

/**
 * JSON reply. Never 502/504: Cloudflare replaces those with its own HTML "Host Error" page, which hides the reason.
 * Upstream failures are reported as 503 with a machine-readable "code".
 */
function shepower_reg_reply(array $body, int $status): WP_REST_Response {
    if ($status === 502 || $status === 504) $status = 503;
    $res = new WP_REST_Response($body, $status);
    $res->header('Cache-Control', 'no-store');
    return $res;
}

/** Server log line without personal data or secrets: only event names, codes, statuses and random ids. */
function shepower_reg_log(string $event, array $ctx = []): void {
    error_log('[shepower-reg] ' . $event . ' ' . wp_json_encode($ctx));
}

function shepower_reg_text($v, int $max): string {
    return is_scalar($v) ? mb_substr(trim(sanitize_textarea_field((string) $v)), 0, $max) : '';
}

function shepower_reg_configured(): bool {
    return defined('SHEPOWER_CRM_SECRET') && strlen((string) SHEPOWER_CRM_SECRET) >= 32
        && filter_var(SHEPOWER_CRM_URL, FILTER_VALIDATE_URL) && strpos((string) SHEPOWER_CRM_URL, 'https://') === 0;
}

/** Same-site check: the form posts from shepower.in pages (Origin, or Referer when Origin is absent). */
function shepower_reg_same_site(): bool {
    $site   = wp_parse_url(home_url(), PHP_URL_HOST);
    $origin = $_SERVER['HTTP_ORIGIN'] ?? ($_SERVER['HTTP_REFERER'] ?? '');
    return $origin !== '' && wp_parse_url($origin, PHP_URL_HOST) === $site;
}

/** Per-IP limit (Cloudflare passes the visitor IP in CF-Connecting-IP). Returns true when the limit is exceeded. */
function shepower_reg_limited(string $bucket, int $max, int $seconds): bool {
    $ip   = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? ($_SERVER['REMOTE_ADDR'] ?? '');
    $key  = 'spreg_' . $bucket . '_' . md5($ip);
    $hits = (int) get_transient($key);
    if ($hits >= $max) return true;
    set_transient($key, $hits + 1, $seconds);
    return false;
}

/** POST JSON to a CRM Edge Function. Returns [status (0 = not reached), decoded body array, transport error]. */
function shepower_reg_post(string $url, string $json, bool $sign): array {
    $headers = ['Content-Type' => 'application/json'];
    if ($sign) {
        $ts = (string) time();
        $headers['X-Channeliam-Timestamp'] = $ts;
        $headers['X-Channeliam-Signature'] = hash_hmac('sha256', $ts . '.' . $json, (string) SHEPOWER_CRM_SECRET);
    }
    $res = wp_remote_post($url, ['timeout' => 45, 'redirection' => 0, 'headers' => $headers, 'body' => $json, 'data_format' => 'body']);
    if (is_wp_error($res)) return [0, [], $res->get_error_code() . ': ' . $res->get_error_message()];
    $j = json_decode((string) wp_remote_retrieve_body($res), true);
    return [(int) wp_remote_retrieve_response_code($res), is_array($j) ? $j : [], ''];
}

/** Turns an unexpected CRM answer into a safe 503 with a reason code, and logs the diagnosis. */
function shepower_reg_upstream_failure(string $route, int $status, array $j, string $transport, string $ref): WP_REST_Response {
    $upstream = isset($j['error']) && is_string($j['error']) ? $j['error'] : (isset($j['message']) && is_string($j['message']) ? $j['message'] : '');
    if ($status === 0) {
        $code = 'crm_unreachable';           // DNS / TLS / timeout / outbound blocked on this server
    } elseif ($status === 401 || $status === 403) {
        $code = 'crm_auth_failed';           // "Invalid signature": secrets differ. "Missing or expired signature": server clock
    } elseif ($status === 404) {
        $code = 'crm_function_missing';      // Edge Function not deployed under this URL
    } elseif ($status === 413) {
        $code = 'too_large';
    } elseif ($status === 429) {
        $code = 'crm_rate_limited';
    } else {
        $code = 'crm_error';                 // 5xx: see the Edge Function logs in Supabase
    }
    shepower_reg_log($route . '_failed', ['code' => $code, 'upstreamStatus' => $status, 'upstream' => mb_substr($upstream, 0, 200),
        'transport' => mb_substr($transport, 0, 200), 'ref' => $ref]);
    if ($code === 'too_large') return shepower_reg_reply(['message' => 'The document is too large. Please upload a file under 5 MB.', 'code' => $code], 413);
    if ($code === 'crm_rate_limited') return shepower_reg_reply(['message' => 'Many people are registering right now. Please try again in a minute.', 'code' => $code], 429);
    return shepower_reg_reply(['message' => 'Registration is temporarily unavailable. Please try again in a few minutes.', 'code' => $code, 'upstreamStatus' => $status], 503);
}

function shepower_reg_submit(WP_REST_Request $req): WP_REST_Response {
    try {
        return shepower_reg_submit_checked($req);
    } catch (Throwable $e) {
        shepower_reg_log('register_exception', ['type' => get_class($e), 'at' => basename($e->getFile()) . ':' . $e->getLine()]);
        return shepower_reg_reply(['message' => 'Registration failed on our side. Please try again in a few minutes.', 'code' => 'relay_exception'], 500);
    }
}

function shepower_reg_submit_checked(WP_REST_Request $req): WP_REST_Response {
    if (!SHEPOWER_REG_LIVE) return shepower_reg_reply(['message' => 'Registrations are not open yet.', 'code' => 'not_live'], 503);
    if (!shepower_reg_configured()) {
        shepower_reg_log('not_configured', ['secretDefined' => defined('SHEPOWER_CRM_SECRET'), 'urlOk' => (bool) filter_var(SHEPOWER_CRM_URL, FILTER_VALIDATE_URL)]);
        return shepower_reg_reply(['message' => 'Registration is temporarily unavailable. Please try again later.', 'code' => 'not_configured'], 503);
    }
    if (!shepower_reg_same_site()) {
        return shepower_reg_reply(['message' => 'Please submit the form from the ShePower website.', 'code' => 'cross_site'], 403);
    }
    // 10 submissions per 10 minutes per visitor.
    if (shepower_reg_limited('rl', 10, 10 * MINUTE_IN_SECONDS)) {
        return shepower_reg_reply(['message' => 'Too many attempts. Please wait a few minutes and try again.', 'code' => 'rate_limited'], 429);
    }

    if ((string) $req->get_param('website') !== '') return shepower_reg_reply(['message' => 'Submission rejected.', 'code' => 'rejected'], 400); // honeypot

    $raw = $req->get_param('payload');
    if (!is_string($raw) || strlen($raw) > 65536) return shepower_reg_reply(['message' => 'Invalid submission.', 'code' => 'invalid'], 400);
    $p = json_decode($raw, true);
    if (!is_array($p)) return shepower_reg_reply(['message' => 'Invalid submission.', 'code' => 'invalid'], 400);

    $form  = strtolower(shepower_reg_text($p['category'] ?? '', 20));
    $forms = shepower_reg_forms();
    if (!isset($forms[$form])) return shepower_reg_reply(['message' => 'Unknown registration form.', 'code' => 'invalid'], 400);
    [$channel, $page, $event] = $forms[$form];

    $ref_path = trim((string) wp_parse_url($_SERVER['HTTP_REFERER'] ?? '', PHP_URL_PATH), '/');
    if ($ref_path !== '' && $ref_path !== $page) return shepower_reg_reply(['message' => 'This form belongs to another page.', 'code' => 'invalid'], 400);
    if (strtoupper(shepower_reg_text($p['eventCode'] ?? '', 20)) !== $event || ($p['registrationType'] ?? '') !== $channel) {
        return shepower_reg_reply(['message' => 'This form does not belong to that event. Please reload the page and try again.', 'code' => 'event_mismatch'], 400);
    }
    if (($p['consent'] ?? false) !== true) return shepower_reg_reply(['message' => 'Please confirm the consent box.', 'code' => 'invalid'], 400);
    $sub = (string) ($p['submissionId'] ?? '');
    if (!preg_match('/^[A-Za-z0-9_-]{8,100}$/', $sub)) return shepower_reg_reply(['message' => 'Invalid submission.', 'code' => 'invalid'], 400);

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
            return shepower_reg_reply(['message' => 'Upload your media ID or a supporting document.', 'code' => 'invalid'], 400);
        }
        if ($file['size'] > 5 * 1024 * 1024) return shepower_reg_reply(['message' => 'The document must be under 5 MB.', 'code' => 'too_large'], 400);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
        if (!in_array($mime, ['application/pdf', 'image/jpeg', 'image/png'], true)) {
            return shepower_reg_reply(['message' => 'The document must be a PDF, JPG or PNG.', 'code' => 'invalid'], 400);
        }
        $body['document'] = ['name' => sanitize_file_name($file['name']), 'type' => $mime, 'data' => base64_encode((string) file_get_contents($file['tmp_name']))];
    } elseif ($file) {
        return shepower_reg_reply(['message' => 'A document is only accepted with the Media form.', 'code' => 'invalid'], 400);
    }

    $json = wp_json_encode($body);
    if ($json === false) {
        shepower_reg_log('register_encode_failed', ['form' => $form, 'ref' => $sub, 'error' => json_last_error_msg()]);
        return shepower_reg_reply(['message' => 'Some characters in the form could not be read. Please check your details.', 'code' => 'invalid'], 400);
    }
    [$status, $j, $transport] = shepower_reg_post((string) SHEPOWER_CRM_URL, $json, true);

    if ($status === 200 || $status === 201) {
        $keep = ['kind', 'registrationNumber', 'duplicate', 'registrationStatus', 'paymentStatus', 'approvalStatus',
                 'students', 'amountDue', 'payment', 'paymentNote', 'documentNote'];
        shepower_reg_log('register_ok', ['form' => $form, 'event' => $event, 'status' => $status, 'ref' => $sub,
            'duplicate' => !empty($j['duplicate']), 'order' => !empty($j['payment'])]);
        return shepower_reg_reply(array_intersect_key($j, array_flip($keep)), $status);
    }
    // Validation answers from the CRM are written for visitors ("Event not found.", "Registrations are closed ...").
    if (in_array($status, [400, 404, 409], true) && isset($j['error']) && is_string($j['error'])) {
        shepower_reg_log('register_rejected', ['form' => $form, 'event' => $event, 'status' => $status, 'reason' => mb_substr($j['error'], 0, 200), 'ref' => $sub]);
        return shepower_reg_reply(['message' => $j['error'], 'code' => $status === 404 ? 'event_unavailable' : 'rejected'], $status === 404 ? 503 : $status);
    }
    return shepower_reg_upstream_failure('register', $status, $j, $transport, $sub);
}

// ---------------------------------------------------------------- payment verification relay
// After Razorpay Checkout, the browser sends the three Razorpay values here. The razorpay-verify Edge Function checks
// the signature with the key secret, fetches the payment from Razorpay, and only then confirms the registration and
// issues QR tickets. Nothing here marks anything as paid.
function shepower_reg_verify(WP_REST_Request $req): WP_REST_Response {
    try {
        if (!SHEPOWER_REG_LIVE) return shepower_reg_reply(['message' => 'Registrations are not open yet.', 'code' => 'not_live'], 503);
        if (!shepower_reg_same_site()) return shepower_reg_reply(['message' => 'Please pay from the ShePower website.', 'code' => 'cross_site'], 403);
        if (shepower_reg_limited('pv', 20, 10 * MINUTE_IN_SECONDS)) {
            return shepower_reg_reply(['message' => 'Too many attempts. Please wait a few minutes.', 'code' => 'rate_limited'], 429);
        }
        $p = $req->get_json_params();
        $order = is_array($p) ? (string) ($p['razorpay_order_id'] ?? '') : '';
        $pay   = is_array($p) ? (string) ($p['razorpay_payment_id'] ?? '') : '';
        $sig   = is_array($p) ? (string) ($p['razorpay_signature'] ?? '') : '';
        if (!preg_match('/^order_\w{6,40}$/', $order) || !preg_match('/^pay_\w{6,40}$/', $pay) || !preg_match('/^[0-9a-f]{64}$/i', $sig)) {
            return shepower_reg_reply(['message' => 'Invalid payment response.', 'code' => 'invalid'], 400);
        }
        $url = defined('SHEPOWER_RZP_VERIFY_URL') ? (string) SHEPOWER_RZP_VERIFY_URL
            : (string) preg_replace('#/[^/]+$#', '/razorpay-verify', (string) SHEPOWER_CRM_URL);
        [$status, $j, $transport] = shepower_reg_post($url, (string) wp_json_encode([
            'razorpay_order_id' => $order, 'razorpay_payment_id' => $pay, 'razorpay_signature' => $sig]), false);

        if ($status === 200 || $status === 202) {
            $keep = ['confirmed', 'status', 'message', 'registrationNumber', 'registrationStatus', 'paymentStatus', 'ticketIssued',
                     'bookingNumber', 'bookingStatus', 'students'];
            shepower_reg_log('verify_ok', ['status' => $status, 'order' => $order, 'confirmed' => !empty($j['confirmed'])]);
            return shepower_reg_reply(array_intersect_key($j, array_flip($keep)), $status);
        }
        if (in_array($status, [400, 401, 404, 409], true) && isset($j['error']) && is_string($j['error'])) {
            shepower_reg_log('verify_rejected', ['status' => $status, 'order' => $order, 'reason' => mb_substr($j['error'], 0, 200)]);
            return shepower_reg_reply(['message' => 'We could not confirm this payment. If money was deducted, it will be confirmed automatically or refunded.',
                'code' => 'payment_not_verified'], $status === 409 ? 409 : 400);
        }
        return shepower_reg_upstream_failure('verify', $status, $j, $transport, $order);
    } catch (Throwable $e) {
        shepower_reg_log('verify_exception', ['type' => get_class($e), 'at' => basename($e->getFile()) . ':' . $e->getLine()]);
        return shepower_reg_reply(['message' => 'We could not confirm the payment right now. It will be confirmed automatically.', 'code' => 'relay_exception'], 500);
    }
}
