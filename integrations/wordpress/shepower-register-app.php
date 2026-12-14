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
}// ---- Generated from integrations/wordpress/register-app/ (app.css, app.html, app.js) by build.mjs. Edit those files, then rebuild.
function shepower_reg_css(): string {
    return '#spr{--o:var(--ocean,#173B68);--r:var(--royal,#285A91);--i:var(--ice,#E8F1F8);--w:var(--softwhite,#FAFCFE);--p:var(--powder,#A9C5DF);--err:#B42318;--ok:#1F7A4D;
  font-family:var(--font-sans,"Plus Jakarta Sans"),system-ui,sans-serif;color:var(--o);max-width:1080px;margin:0 auto;padding:clamp(2rem,6vw,5rem) clamp(1rem,4vw,2rem) 5rem;line-height:1.6}
#spr button,#spr input,#spr select,#spr textarea{white-space:normal;text-transform:none;letter-spacing:normal;box-shadow:none;text-shadow:none;margin:0;border-radius:0;line-height:1.4}
#spr a.spr-btn{text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
#spr *{box-sizing:border-box}
#spr h1,#spr h2,#spr h3{font-family:var(--font-serif,"Cormorant Garamond"),Georgia,serif;font-weight:500;line-height:1.1;margin:0;color:var(--o)}
#spr .spr-eyebrow{font-size:.72rem;font-weight:600;letter-spacing:.18em;text-transform:uppercase;color:var(--r);margin:0 0 .75rem}
#spr .spr-head{max-width:640px;margin-bottom:2.5rem}
#spr .spr-head h1{font-size:clamp(2.4rem,6vw,3.6rem)}
#spr .spr-head p{margin:1rem 0 0;color:#3d5675;font-size:1rem}
#spr .spr-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem}
@media(max-width:960px){
#spr .spr-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){
#spr .spr-cards{grid-template-columns:1fr}}
#spr .spr-meta{display:inline-block;margin:1.25rem 0 0;padding:.45rem .8rem;border-left:2px solid var(--r);background:var(--i);font-size:.82rem;font-weight:600;color:var(--o)}
#spr .spr-meta:empty{display:none}
#spr .spr-cards.spr-n3{grid-template-columns:repeat(3,minmax(0,1fr))}
@media(max-width:720px){
#spr .spr-cards.spr-n3{grid-template-columns:1fr}}
#spr .spr-card{min-height:100%}
#spr .spr-hint strong{font-weight:600;color:var(--o)}
#spr .spr-card{display:flex;flex-direction:column;gap:.6rem;text-align:left;background:#fff;border:1px solid var(--p);padding:1.5rem;cursor:pointer;font:inherit;color:inherit;transition:border-color .2s,box-shadow .2s,transform .2s}
#spr .spr-card:hover{border-color:var(--r);box-shadow:0 10px 30px rgba(23,59,104,.08);transform:translateY(-2px)}
#spr .spr-card:focus-visible,#spr .spr-btn:focus-visible,#spr .spr-loc input:focus-visible+span,#spr input:focus-visible,#spr select:focus-visible,#spr textarea:focus-visible{outline:2px solid var(--r);outline-offset:2px}
#spr .spr-card h2{font-size:1.75rem}
#spr .spr-card p{margin:0;font-size:.9rem;color:#3d5675;flex:1}
#spr .spr-tag{align-self:flex-start;font-size:.68rem;font-weight:600;letter-spacing:.14em;text-transform:uppercase;padding:.3rem .6rem;background:var(--i);color:var(--o)}
#spr .spr-card .spr-go{font-size:.72rem;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--r)}
#spr .spr-panel{background:#fff;border:1px solid var(--p);padding:clamp(1.25rem,4vw,2.5rem);max-width:760px}
#spr .spr-top{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:1.5rem;flex-wrap:wrap}
#spr .spr-back{background:none;border:0;padding:0;font:inherit;font-size:.8rem;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--r);cursor:pointer}
#spr .spr-steps{display:flex;gap:.4rem;list-style:none;margin:0 0 .5rem;padding:0}
#spr .spr-steps li{flex:1;height:4px;background:var(--i)}
#spr .spr-steps li.on{background:var(--r)}
#spr .spr-steplabel{font-size:.8rem;color:#3d5675;margin:0 0 1.75rem}
#spr .spr-panel h2{font-size:2rem;margin-bottom:.25rem}
#spr .spr-grid{display:grid;grid-template-columns:1fr 1fr;gap:1rem 1.25rem}
@media(max-width:640px){
#spr .spr-grid{grid-template-columns:1fr}}
#spr .spr-f{display:flex;flex-direction:column;gap:.35rem}
#spr .spr-f.full{grid-column:1/-1}
#spr label,#spr legend{font-size:.82rem;font-weight:600;color:var(--o)}
#spr .req{color:var(--err)}
#spr input,#spr select,#spr textarea{font:inherit;font-size:1rem;color:var(--o);background:var(--w);border:1px solid var(--p);border-radius:0;padding:.75rem .85rem;width:100%;min-height:48px}
#spr textarea{min-height:110px;resize:vertical}
#spr [aria-invalid=true]{border-color:var(--err);background:#fff8f7}
#spr .spr-hint{font-size:.78rem;color:#5b7290}
#spr .spr-err{font-size:.78rem;color:var(--err);min-height:0}
#spr fieldset{border:0;padding:0;margin:0}
#spr .spr-locs{display:grid;grid-template-columns:repeat(3,1fr);gap:.75rem;margin-top:.5rem}
@media(max-width:560px){
#spr .spr-locs{grid-template-columns:1fr}}
#spr .spr-loc{position:relative;display:block;cursor:pointer}
#spr .spr-loc input{position:absolute;opacity:0;width:1px;height:1px}
#spr .spr-loc span{display:block;border:1px solid var(--p);padding:.9rem 1rem;background:var(--w);font-weight:600}
#spr .spr-loc small{display:block;font-weight:400;color:#5b7290;font-size:.78rem}
#spr .spr-loc input:checked+span{border-color:var(--r);background:var(--i);box-shadow:inset 0 0 0 1px var(--r)}
#spr .spr-actions{display:flex;justify-content:space-between;gap:1rem;margin-top:2rem;flex-wrap:wrap}
#spr .spr-btn{font:inherit;font-size:.75rem;font-weight:600;letter-spacing:.16em;text-transform:uppercase;padding:1rem 1.75rem;border:1px solid var(--o);background:var(--o);color:var(--w);cursor:pointer;min-height:48px;transition:background .2s}
#spr .spr-btn:hover{background:var(--r);border-color:var(--r)}
#spr .spr-btn.ghost{background:transparent;color:var(--o)}
#spr .spr-btn.ghost:hover{background:var(--i)}
#spr .spr-btn[disabled]{opacity:.6;cursor:progress}
#spr .spr-att{border:1px solid var(--i);padding:1rem;margin-top:.75rem}
#spr .spr-att h3{font-size:1.2rem;margin-bottom:.75rem;font-family:inherit;font-weight:600}
#spr .spr-review{margin:0;display:grid;grid-template-columns:minmax(120px,30%) 1fr;gap:.5rem 1rem;font-size:.92rem}
#spr .spr-review dt{color:#5b7290}
#spr .spr-review dd{margin:0;word-break:break-word}
#spr .spr-check{display:flex;gap:.75rem;align-items:flex-start;margin-top:1.5rem}
#spr .spr-check input{width:20px;min-height:20px;height:20px;margin-top:.2rem;flex:none}
#spr .spr-check label{font-weight:400;font-size:.88rem}
#spr .spr-alert{padding:.9rem 1rem;margin-bottom:1.25rem;font-size:.9rem;border-left:3px solid var(--err);background:#fff8f7;color:var(--err)}
#spr .spr-done{text-align:left}
#spr .spr-done .spr-mark{width:48px;height:48px;border-radius:50%;background:var(--i);display:grid;place-items:center;color:var(--ok);font-size:1.5rem;margin-bottom:1rem}
#spr .spr-done p{color:#3d5675}
#spr .spr-ref{display:inline-block;font-weight:600;letter-spacing:.06em;background:var(--i);padding:.35rem .7rem;margin:.25rem 0 1rem}
#spr .spr-note{font-size:.8rem;color:#5b7290;margin-top:1rem}
#spr .spr-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
#spr .spr-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}';
}

function shepower_reg_html(): string {
    return '<div class="spr" id="spr">
  <div class="spr-head">
    <p class="spr-eyebrow" id="spr-eyebrow">She Power 2027</p>
    <h1 id="spr-title">Registration</h1>
    <p id="spr-intro"></p>
    <p class="spr-meta" id="spr-meta"></p>
  </div>
  <div id="spr-view" aria-live="polite"></div>
  <noscript><p>Please enable JavaScript to register.</p></noscript>
</div>';
}

function shepower_reg_js(): string {
    return '(function(){
\'use strict\';
var CFG=window.SPREG||{live:false};
var MODE=CFG.mode===\'roadshow\'?\'roadshow\':\'summit\';
var SITES={
 summit:{eyebrow:\'She Power 2027 · Mega Summit\',title:\'ShePower 2027 — Mega Summit, Kochi\',
  intro:\'Choose a registration type. It takes about two minutes, and you can review everything before you submit.\',meta:\'Venue city: Kochi, Kerala\',cta:\'Register\',back:\'All registration types\',
  cats:{
   delegate:{title:\'Delegate Pass\',tag:\'Paid\',desc:\'Full access to the summit sessions, networking and experiences.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\']],[\'Professional\',[\'organization\',\'designation\']]]},
   speaker:{title:\'Speaker Pass\',tag:\'By invitation / approval\',desc:\'Apply to share expertise and experience at the summit.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\']],[\'Your profile\',[\'organization\',\'designation\',\'profile\',\'experience\',\'profileUrl\']]]},
   media:{title:\'Media\',tag:\'Free · Approval required\',desc:\'Media accreditation for journalists and creators.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\']],[\'Media credentials\',[\'organization\',\'designation\',\'mediaId\',\'profileUrl\']]]},
   student:{title:\'Student Group\',tag:\'Group registration\',desc:\'Institutional participation for student groups.\',event:\'SP27-KOCHI\',eventLabel:\'Mega Summit · Kochi\',
    steps:[[\'Institution\',[\'institution\',\'coordinator\',\'email\',\'phone\']],[\'Students\',[\'studentCount\',\'students\']]]}}},
 roadshow:{eyebrow:\'She Power 2027 · Roadshows\',title:\'ShePower 2027 — Roadshows\',
  intro:\'Bringing leadership, conversations and opportunities closer to women across Kerala.\',meta:\'Roadshows are separate from the Kochi Mega Summit. Dates and venues will be announced.\',cta:\'Register for this roadshow\',back:\'All roadshows\',
  cats:{
   tvm:{title:\'Thiruvananthapuram\',tag:\'TVM\',desc:\'ShePower Roadshow in the capital city. Date and venue to be announced.\',event:\'SP27-TVM\',eventLabel:\'Roadshow · Thiruvananthapuram\',
    optional:[\'organization\'],steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\',\'organization\']]]},
   calicut:{title:\'Calicut\',tag:\'CLT\',desc:\'ShePower Roadshow in Kozhikode. Date and venue to be announced.\',event:\'SP27-CLT\',eventLabel:\'Roadshow · Calicut\',
    optional:[\'organization\'],steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\',\'organization\']]]},
   thrissur:{title:\'Thrissur\',tag:\'TCR\',desc:\'ShePower Roadshow in the cultural capital. Date and venue to be announced.\',event:\'SP27-TCR\',eventLabel:\'Roadshow · Thrissur\',
    optional:[\'organization\'],steps:[[\'Your details\',[\'fullName\',\'email\',\'phone\',\'organization\']]]}}}
};
var SITE=SITES[MODE],CATS=SITE.cats;
if(CFG.events)Object.keys(CATS).forEach(function(k){if(CFG.events[k])CATS[k].event=CFG.events[k]});
var F={
 fullName:{label:\'Full name\',type:\'text\',req:1,ac:\'name\',max:120},
 email:{label:\'Email\',type:\'email\',req:1,ac:\'email\',max:200},
 phone:{label:\'Phone\',type:\'tel\',req:1,ac:\'tel\',hint:\'Include the country code if outside India.\',max:20},
 organization:{label:\'Organization\',type:\'text\',req:1,ac:\'organization\',max:160},
 designation:{label:\'Designation\',type:\'text\',req:1,ac:\'organization-title\',max:120},
 profile:{label:\'Professional profile\',type:\'textarea\',req:1,full:1,hint:\'A short bio, in under 150 words.\',max:1500},
 experience:{label:\'Experience\',type:\'textarea\',req:1,full:1,hint:\'Topics you speak on and past speaking experience.\',max:1500},
 profileUrl:{label:\'Profile or portfolio URL\',type:\'url\',req:0,full:1,ac:\'url\',max:300,ph:\'https://\'},
 mediaId:{label:\'Media ID or supporting document\',type:\'file\',req:1,full:1,hint:\'PDF, JPG or PNG, up to 5 MB.\'},
 institution:{label:\'Institution / college name\',type:\'text\',req:1,full:1,ac:\'organization\',max:200},
 coordinator:{label:\'Faculty coordinator\',type:\'text\',req:1,ac:\'name\',max:120},
 studentCount:{label:\'Number of students\',type:\'number\',req:1,min:1,max:100},
 students:{label:\'Student details\',type:\'students\'}
};
F.email.labelFor={student:\'Coordinator email\'};F.phone.labelFor={student:\'Coordinator phone\'};
F.organization.labelFor={media:\'Media organization\'};

var view=document.getElementById(\'spr-view\'), st=null;
[\'eyebrow\',\'title\',\'intro\',\'meta\'].forEach(function(k){var el=document.getElementById(\'spr-\'+k);if(el)el.textContent=SITE[k]});
function esc(s){return String(s==null?\'\':s).replace(/[&<>"\']/g,function(c){return{\'&\':\'&amp;\',\'<\':\'&lt;\',\'>\':\'&gt;\',\'"\':\'&quot;\',"\'":\'&#39;\'}[c]})}
function isReq(k){return !!F[k].req&&(CATS[st.cat].optional||[]).indexOf(k)<0}
function lab(k){var f=F[k];return (f.labelFor&&f.labelFor[st.cat])||f.label}
function uid(){return \'web-\'+(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2))}

function home(){
 st=null; history.replaceState(null,\'\',location.pathname);
 view.innerHTML=\'<div class="spr-cards spr-n\'+Object.keys(CATS).length+\'">\'+Object.keys(CATS).map(function(k){var c=CATS[k];
  return \'<button type="button" class="spr-card" data-cat="\'+k+\'"><span class="spr-tag">\'+c.tag+\'</span><h2>\'+c.title+\'</h2><p>\'+c.desc+\'</p><span class="spr-go">\'+SITE.cta+\' →</span></button>\'}).join(\'\')+\'</div>\';
 view.querySelectorAll(\'[data-cat]\').forEach(function(b){b.onclick=function(){start(b.dataset.cat)}});
}
function start(cat){st={cat:cat,step:0,data:{studentCount:\'\',students:[]},sub:uid()};history.replaceState(null,\'\',\'#\'+cat);render();focusTop()}
function focusTop(){var h=view.querySelector(\'h2\');if(h){h.setAttribute(\'tabindex\',\'-1\');h.focus({preventScroll:true});}document.getElementById(\'spr\').scrollIntoView({behavior:\'smooth\',block:\'start\'})}

function field(k){
 var f=F[k],v=st.data[k]==null?\'\':st.data[k],id=\'spr-\'+k,req=isReq(k)?\' <span class="req" aria-hidden="true">*</span>\':\'\',
  hint=f.hint?\'<span class="spr-hint" id="\'+id+\'-h">\'+f.hint+\'</span>\':\'\',
  desc=\' aria-describedby="\'+(f.hint?id+\'-h \':\'\')+id+\'-e"\',err=\'<span class="spr-err" id="\'+id+\'-e"></span>\',
  common=\' id="\'+id+\'" name="\'+k+\'"\'+(isReq(k)?\' required aria-required="true"\':\'\')+desc;
 if(f.type===\'students\') return \'<div class="spr-f full" id="spr-students"><p class="spr-hint">Enter each student\\\'s name. Email and phone are optional; each student gets their own QR ticket.</p><div id="spr-att"></div>\'+err.replace(id+\'-e\',\'spr-students-e\')+\'</div>\';
 var input=f.type===\'textarea\'?\'<textarea\'+common+\' maxlength="\'+f.max+\'">\'+esc(v)+\'</textarea>\':
  f.type===\'file\'?\'<input type="file"\'+common+\' accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">\'+(st.data.mediaIdName?\'<span class="spr-hint">Selected: \'+esc(st.data.mediaIdName)+\'</span>\':\'\'):
  \'<input type="\'+f.type+\'"\'+common+\' value="\'+esc(v)+\'"\'+(f.ac?\' autocomplete="\'+f.ac+\'"\':\'\')+(f.max&&f.type!==\'number\'?\' maxlength="\'+f.max+\'"\':\'\')+(f.type===\'number\'?\' min="\'+f.min+\'" max="\'+f.max+\'" inputmode="numeric"\':\'\')+(f.type===\'tel\'?\' inputmode="tel"\':\'\')+(f.ph?\' placeholder="\'+f.ph+\'"\':\'\')+\'>\';
 return \'<div class="spr-f\'+(f.full?\' full\':\'\')+\'"><label for="\'+id+\'">\'+lab(k)+req+\'</label>\'+input+hint+err+\'</div>\';
}

function attendees(){
 var box=document.getElementById(\'spr-att\');if(!box)return;
 var n=Math.max(0,Math.min(100,parseInt(st.data.studentCount,10)||0));
 while(st.data.students.length<n)st.data.students.push({name:\'\',email:\'\',phone:\'\'});
 st.data.students.length=n;
 box.innerHTML=st.data.students.map(function(s,i){var p=\'spr-s\'+i;return \'<div class="spr-att"><h3>Student \'+(i+1)+\'</h3><div class="spr-grid">\'+
  \'<div class="spr-f"><label for="\'+p+\'n">Name <span class="req" aria-hidden="true">*</span></label><input id="\'+p+\'n" data-i="\'+i+\'" data-k="name" required aria-required="true" maxlength="120" value="\'+esc(s.name)+\'" aria-describedby="\'+p+\'n-e"><span class="spr-err" id="\'+p+\'n-e"></span></div>\'+
  \'<div class="spr-f"><label for="\'+p+\'e">Email</label><input id="\'+p+\'e" type="email" data-i="\'+i+\'" data-k="email" maxlength="200" value="\'+esc(s.email)+\'" aria-describedby="\'+p+\'e-e"><span class="spr-err" id="\'+p+\'e-e"></span></div>\'+
  \'<div class="spr-f"><label for="\'+p+\'p">Phone</label><input id="\'+p+\'p" type="tel" inputmode="tel" data-i="\'+i+\'" data-k="phone" maxlength="20" value="\'+esc(s.phone)+\'" aria-describedby="\'+p+\'p-e"><span class="spr-err" id="\'+p+\'p-e"></span></div></div></div>\'}).join(\'\');
 box.querySelectorAll(\'input\').forEach(function(el){el.oninput=function(){st.data.students[el.dataset.i][el.dataset.k]=el.value.trim()}});
}

function render(){
 var c=CATS[st.cat],steps=c.steps,total=steps.length+1,review=st.step===steps.length;
 var bar=\'<ol class="spr-steps" aria-hidden="true">\'+Array.from({length:total},function(_,i){return \'<li class="\'+(i<=st.step?\'on\':\'\')+\'"></li>\'}).join(\'\')+\'</ol>\'+
  \'<p class="spr-steplabel">Step \'+(st.step+1)+\' of \'+total+\' · \'+(review?\'Review\':steps[st.step][0])+\'</p>\';
 var body=review?reviewHtml():\'<div class="spr-grid">\'+steps[st.step][1].map(field).join(\'\')+\'</div>\';
 view.innerHTML=\'<div class="spr-panel"><div class="spr-top"><button type="button" class="spr-back" id="spr-change">← \'+SITE.back+\'</button><span class="spr-tag">\'+c.tag+\'</span></div>\'+
  bar+\'<h2>\'+(review?\'Review and submit\':c.title)+\'</h2><p class="spr-hint" style="margin:0 0 1.5rem">\'+(review?\'Check your details. You can go back to change anything.\':\'Event: <strong>\'+c.eventLabel+\'</strong>. Fields marked <span class="req">*</span> are required.\')+\'</p>\'+
  \'<div id="spr-alert" role="alert"></div><form id="spr-form" novalidate><div class="spr-hp" aria-hidden="true"><label>Leave empty<input name="website" tabindex="-1" autocomplete="off"></label></div>\'+body+
  \'<div class="spr-actions">\'+(st.step>0?\'<button type="button" class="spr-btn ghost" id="spr-prev">Back</button>\':\'<span></span>\')+
  \'<button type="submit" class="spr-btn" id="spr-next">\'+(review?submitLabel():\'Continue\')+\'</button></div></form></div>\';
 document.getElementById(\'spr-change\').onclick=home;
 var prev=document.getElementById(\'spr-prev\');if(prev)prev.onclick=function(){collect();st.step--;render();focusTop()};
 var cnt=document.getElementById(\'spr-studentCount\');if(cnt){cnt.oninput=function(){collect();attendees()}}
 attendees();
 document.getElementById(\'spr-form\').onsubmit=function(e){e.preventDefault();if(review)return submit();collect();if(validate()){st.step++;render();focusTop()}};
}
function submitLabel(){return {delegate:\'Submit and continue to payment\',student:\'Submit group and continue to payment\',speaker:\'Submit application\',media:\'Submit for accreditation\'}[st.cat]||\'Submit registration\'}

function collect(){
 var form=document.getElementById(\'spr-form\');if(!form)return;
 form.querySelectorAll(\'input[name],textarea[name],select[name]\').forEach(function(el){
  if(el.name===\'website\')return;
  if(el.type===\'radio\'){if(el.checked)st.data[el.name]=el.value;return}
  if(el.type===\'file\'){if(el.files&&el.files[0]){st.data.mediaIdFile=el.files[0];st.data.mediaIdName=el.files[0].name}return}
  st.data[el.name]=el.value.trim()});
}
var EMAIL=/^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$/;
function digits(v){return String(v||\'\').replace(/\\D/g,\'\').length}
function check(k,v){
 var f=F[k];
 if(f.type===\'file\'){var file=st.data.mediaIdFile;if(!file)return f.req?\'Upload your media ID or a supporting document.\':\'\';
  if(!/\\.(pdf|jpe?g|png)$/i.test(file.name))return \'Use a PDF, JPG or PNG file.\';if(file.size>5*1024*1024)return \'The file must be 5 MB or smaller.\';return \'\'}
 if(isReq(k)&&!v)return lab(k)+\' is required.\';
 if(!v)return \'\';
 if(f.type===\'email\'&&!EMAIL.test(v))return \'Enter a valid email address, like name@example.com.\';
 if(f.type===\'tel\'&&(digits(v)<10||digits(v)>15))return \'Enter a phone number with 10 to 15 digits.\';
 if(f.type===\'url\'&&!/^https?:\\/\\/[^\\s.]+\\.[^\\s]+$/i.test(v))return \'Enter a full link starting with https://\';
 if(f.type===\'number\'){var n=parseInt(v,10);if(!(n>=f.min&&n<=f.max))return \'Enter a number from \'+f.min+\' to \'+f.max+\'.\'}
 if((k===\'fullName\'||k===\'coordinator\')&&v.length<2)return \'Enter the full name.\';
 return \'\';
}
function setErr(id,msg){var el=document.getElementById(id),e=document.getElementById(id+\'-e\');if(el)el.setAttribute(\'aria-invalid\',msg?\'true\':\'false\');if(e)e.textContent=msg}
function validate(){
 var bad=[],keys=CATS[st.cat].steps[st.step][1];
 keys.forEach(function(k){if(k===\'students\')return;var m=check(k,st.data[k]);setErr(\'spr-\'+k,m);if(m)bad.push(\'spr-\'+k)});
 if(keys.indexOf(\'students\')>-1){
  st.data.students.forEach(function(s,i){var p=\'spr-s\'+i,m;
   m=s.name.length<2?\'Enter the student\\\'s name.\':\'\';setErr(p+\'n\',m);if(m)bad.push(p+\'n\');
   m=s.email&&!EMAIL.test(s.email)?\'Enter a valid email or leave it empty.\':\'\';setErr(p+\'e\',m);if(m)bad.push(p+\'e\');
   m=s.phone&&(digits(s.phone)<10||digits(s.phone)>15)?\'Use 10 to 15 digits or leave it empty.\':\'\';setErr(p+\'p\',m);if(m)bad.push(p+\'p\')});
 }
 var a=document.getElementById(\'spr-alert\');
 a.innerHTML=bad.length?\'<div class="spr-alert">Please fix \'+bad.length+\' field\'+(bad.length>1?\'s\':\'\')+\' before continuing.</div>\':\'\';
 if(bad.length){var first=document.getElementById(bad[0]);var t=first&&(first.matches(\'fieldset\')?first.querySelector(\'input\'):first);if(t)t.focus()}
 return !bad.length;
}

function reviewHtml(){
  var rows=[\'<dt>Event</dt><dd>\'+esc(CATS[st.cat].eventLabel)+\'</dd>\'];CATS[st.cat].steps.forEach(function(s){s[1].forEach(function(k){
  var v=k===\'mediaId\'?st.data.mediaIdName:k===\'students\'?st.data.students.map(function(s){return s.name}).join(\', \'):st.data[k];
  rows.push(\'<dt>\'+esc(lab(k))+\'</dt><dd>\'+(v?esc(v):\'—\')+\'</dd>\')})});
 return \'<dl class="spr-review">\'+rows.join(\'\')+\'</dl><div class="spr-check"><input type="checkbox" id="spr-consent" required aria-required="true" aria-describedby="spr-consent-e"><label for="spr-consent">I confirm these details are correct and agree that Channeliam may contact me about She Power 2027 by email and WhatsApp.</label></div><span class="spr-err" id="spr-consent-e"></span>\';
}

function payload(){
 var d=st.data,p={eventCode:CATS[st.cat].event,registrationType:MODE,category:st.cat,submissionId:st.sub,consent:true};
 [\'fullName\',\'email\',\'phone\',\'organization\',\'designation\',\'profile\',\'experience\',\'profileUrl\',\'institution\',\'coordinator\',\'studentCount\'].forEach(function(k){if(d[k])p[k]=d[k]});
 if(st.cat===\'student\'){p.fullName=d.coordinator;p.organization=d.institution;p.students=d.students}
 return p;
}

function submit(){
 var c=document.getElementById(\'spr-consent\');
 if(!c.checked){setErr(\'spr-consent\',\'Please confirm to continue.\');c.focus();return}
 var btn=document.getElementById(\'spr-next\'),alert=document.getElementById(\'spr-alert\');
 if(document.querySelector(\'#spr-form [name=website]\').value)return; // bot
 btn.disabled=true;btn.textContent=\'Submitting…\';alert.innerHTML=\'\';
 if(!CFG.live){setTimeout(function(){done({preview:true,registrationNumber:\'PREVIEW\'})},600);return}
 var body=new FormData();body.append(\'payload\',JSON.stringify(payload()));body.append(\'website\',document.querySelector(\'#spr-form [name=website]\').value);if(st.data.mediaIdFile)body.append(\'mediaId\',st.data.mediaIdFile);
 fetch(CFG.endpoint,{method:\'POST\',body:body,credentials:\'omit\'})
  .then(function(r){return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(j.message||j.error||\'Registration failed. Please try again.\');return j})})
  .then(done)
  .catch(function(e){btn.disabled=false;btn.textContent=submitLabel();alert.innerHTML=\'<div class="spr-alert">\'+esc(e.message)+\' Your details are kept; you can try again.</div>\';alert.focus&&alert.focus()});
}

function done(res){
 var msg={
  delegate:[\'Registration received\',\'Next, complete the payment to confirm your Delegate Pass. Your QR ticket is emailed once payment is verified.\'],
  student:[\'Group registration received\',\'Next, complete the group payment. Each student\\\'s QR ticket is emailed to the coordinator once payment is verified.\'],
  speaker:[\'Application received\',\'Our programme team will review your application and contact you by email. There is nothing to pay.\'],
  media:[\'Accreditation request received\',\'We will review your request and email you. Your media pass is issued once approved.\']}[st.cat]
  ||[\'Registration received\',\'Thank you for registering for the \'+CATS[st.cat].title+\' roadshow. We will email you the date, venue and next steps once they are announced.\'];
 var pay=res.payment&&res.payment.orderId?res.payment:null,paid=res.paymentStatus===\'Paid\'||res.paymentStatus===\'Complimentary\';
 if(!pay&&!res.preview&&res.paymentStatus===\'Pending\'&&!res.paymentNote&&res.approvalStatus!==\'Pending Approval\'&&(st.cat===\'delegate\'||st.cat===\'student\'))
  res.paymentNote=\'Online payment could not be started. Our team will contact you to complete the payment.\';
 if(paid&&res.duplicate)msg=[\'You are already registered\',\'We found an existing registration for these details. Your QR ticket has been sent to your email.\'];
 else if(res.duplicate)msg=[msg[0],\'We found your earlier submission, so nothing new was created. \'+msg[1]];
 view.innerHTML=\'<div class="spr-panel spr-done" role="status"><div class="spr-mark" aria-hidden="true">✓</div><h2 tabindex="-1">\'+msg[0]+\'</h2>\'+
  \'<p>Your reference</p><span class="spr-ref">\'+esc(res.registrationNumber||\'\')+\'</span><p id="spr-donemsg">\'+(pay?\'Complete the payment to confirm your registration. Your QR ticket is emailed only after the payment is verified.\':msg[1])+\'</p>\'+
  (pay?\'<div id="spr-alert" role="alert"></div><p class="spr-hint">Amount: <strong>\'+money(pay.amount,pay.currency)+\'</strong>. Payments are processed securely by Razorpay.</p>\':\'\')+
  (res.paymentNote?\'<p class="spr-note">\'+esc(res.paymentNote)+\'</p>\':\'\')+
  (res.documentNote?\'<p class="spr-note">\'+esc(res.documentNote)+\'</p>\':\'\')+
  (res.preview?\'<p class="spr-note">Preview mode: nothing was sent. Registrations open once the CRM connection is switched on.</p>\':\'\')+
  \'<div class="spr-actions"><button type="button" class="spr-btn ghost" id="spr-again">Register someone else</button>\'+
  (pay?\'<button type="button" class="spr-btn" id="spr-pay">Pay \'+money(pay.amount,pay.currency)+\'</button>\':\'<a class="spr-btn" href="/">Back to She Power</a>\')+\'</div></div>\';
 document.getElementById(\'spr-again\').onclick=home;focusTop();
 if(pay){var b=document.getElementById(\'spr-pay\');b.onclick=function(){checkout(pay,res)};checkout(pay,res)}
}

function money(paise,cur){var v=(Number(paise)||0)/100;return (cur&&cur!==\'INR\'?cur+\' \':\'₹\')+(v%1?v.toFixed(2):String(v))}
function payMsg(html,isErr){var a=document.getElementById(\'spr-alert\');if(a)a.innerHTML=html?\'<div class="spr-alert"\'+(isErr?\'\':\' style="border-left-color:var(--ok);color:var(--o);background:var(--i)"\')+\'>\'+html+\'</div>\':\'\'}
var rzpLoading=null;
function loadRzp(){
 if(window.Razorpay)return Promise.resolve();
 if(rzpLoading)return rzpLoading;
 rzpLoading=new Promise(function(ok,fail){var s=document.createElement(\'script\');s.src=\'https://checkout.razorpay.com/v1/checkout.js\';s.async=true;
  s.onload=function(){ok()};s.onerror=function(){rzpLoading=null;fail(new Error(\'load\'))};document.head.appendChild(s)});
 return rzpLoading;
}
function checkout(pay,res){
 var b=document.getElementById(\'spr-pay\');if(b){b.disabled=true;b.textContent=\'Opening payment…\'}
 payMsg(\'\');
 var failed=\'\';
 loadRzp().then(function(){
  var rzp=new window.Razorpay({key:pay.keyId,order_id:pay.orderId,amount:pay.amount,currency:pay.currency||\'INR\',name:pay.name||\'ShePower 2027\',
   description:pay.description||\'\',prefill:pay.prefill||{},theme:{color:\'#173B68\'},
   handler:function(r){verifyPay(r,res)},
   modal:{ondismiss:function(){resetPay(pay);payMsg((failed?esc(failed)+\' \':\'\')+\'Payment not completed. Your registration is saved; you can pay now or later with the same reference.\',true)}}});
  rzp.on(\'payment.failed\',function(r){failed=(r&&r.error&&r.error.description)||\'The payment failed.\'});
  rzp.open();resetPay(pay);
 }).catch(function(){resetPay(pay);payMsg(\'The payment window could not be loaded. Check your connection and press Pay again.\',true)});
}
function resetPay(pay){var b=document.getElementById(\'spr-pay\');if(b){b.disabled=false;b.textContent=\'Pay \'+money(pay.amount,pay.currency)}}
function verifyPay(r,res){
 var b=document.getElementById(\'spr-pay\');if(b){b.disabled=true;b.textContent=\'Confirming payment…\'}
 payMsg(\'Confirming your payment. Please keep this page open.\');
 fetch(CFG.verify,{method:\'POST\',headers:{\'Content-Type\':\'application/json\'},credentials:\'omit\',
  body:JSON.stringify({razorpay_order_id:r.razorpay_order_id,razorpay_payment_id:r.razorpay_payment_id,razorpay_signature:r.razorpay_signature})})
  .then(function(x){return x.json().catch(function(){return{}}).then(function(j){return{status:x.status,j:j}})})
  .then(function(o){
   if(o.status===200&&o.j.confirmed){paidDone(res,o.j,\'Your payment is confirmed. Your QR ticket\'+(st.cat===\'student\'?\'s are\':\' is\')+\' being emailed to you.\');return}
   if(o.status===202){paidDone(res,o.j,\'Payment received. Confirmation and your QR ticket will follow by email shortly.\');return}
   throw new Error(o.j.message||\'We could not confirm the payment yet.\');
  })
  .catch(function(e){if(b){b.remove()}var t=e&&e.message&&e.message.indexOf(\'deducted\')>-1?e.message:\'We could not confirm the payment yet. If money was deducted, it is confirmed automatically or refunded by Razorpay.\';
   payMsg(esc(t)+\' Your reference is \'+esc(res.registrationNumber||\'\')+\'.\',true)});
}
function paidDone(res,j,text){
 var m=document.getElementById(\'spr-donemsg\');if(m)m.textContent=text;
 var h=view.querySelector(\'.spr-done h2\');if(h)h.textContent=j.confirmed?\'Payment confirmed\':\'Payment received\';
 var b=document.getElementById(\'spr-pay\');if(b)b.outerHTML=\'<a class="spr-btn" href="/">Back to She Power</a>\';
 payMsg(\'\');
}

function route(){var h=location.hash.slice(1);if(CATS[h]){if(!st||st.cat!==h)start(h)}else if(!h)home()}
window.addEventListener(\'hashchange\',route);
route();
})();';
}
