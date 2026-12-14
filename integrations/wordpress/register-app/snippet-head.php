<?php
/**
 * ShePower 2027 — registration app: Mega Summit (Kochi) at /register/ and Roadshows (TVM, CLT, TCR) at /roadshow/
 *
 * Install: Code Snippets → Add New → PHP, paste this whole file, "Run everywhere", Activate.
 * It renders only on the pages with slugs "register" (Mega Summit) and "roadshow" (Roadshows); the header/footer stay.
 * Each registration carries an explicit eventCode (SP27-KOCHI, SP27-TVM, SP27-CLT, SP27-TCR); the two pages never share categories.
 *
 * Phase 2 (this version): UI only. SHEPOWER_REG_LIVE is false, so nothing is sent anywhere;
 * the final step shows a preview confirmation. Phase 4 adds the server-side submission route.
 * No secrets live in this file.
 */
if (!defined('ABSPATH')) exit;

if (!defined('SHEPOWER_REG_LIVE')) define('SHEPOWER_REG_LIVE', false);

function shepower_reg_is_page(): bool {
    return is_page(['register', 'roadshow']);
}

add_action('wp_enqueue_scripts', function () {
    if (!shepower_reg_is_page()) return;
    wp_register_style('shepower-reg', false, [], '1.1.0');
    wp_enqueue_style('shepower-reg');
    wp_add_inline_style('shepower-reg', shepower_reg_css());
    wp_register_script('shepower-reg', false, [], '1.1.0', true);
    wp_enqueue_script('shepower-reg');
    wp_add_inline_script('shepower-reg', 'window.SPREG=' . wp_json_encode([
        'live'     => (bool) SHEPOWER_REG_LIVE,
        'mode'     => is_page('roadshow') ? 'roadshow' : 'summit',
        'endpoint' => esc_url_raw(rest_url('shepower/v1/register')),
        'nonce'    => wp_create_nonce('wp_rest'),
    ]) . ';' . shepower_reg_js());
});

// Replace the page content with the app; the page itself keeps the theme header/footer.
add_filter('the_content', function ($content) {
    if (!shepower_reg_is_page() || !in_the_loop() || !is_main_query()) return $content;
    return shepower_reg_html();
}, 20);

