<?php
/**
 * ShePower 2027 — registration app for https://shepower.in/register/
 *
 * Install: Code Snippets → Add New → PHP, paste this whole file, "Run everywhere", Activate.
 * It renders only on the WordPress page with slug "register" (the Elementor header/footer stay).
 *
 * Phase 2 (this version): UI only. SHEPOWER_REG_LIVE is false, so nothing is sent anywhere;
 * the final step shows a preview confirmation. Phase 4 adds the server-side submission route.
 * No secrets live in this file.
 */
if (!defined('ABSPATH')) exit;

if (!defined('SHEPOWER_REG_LIVE')) define('SHEPOWER_REG_LIVE', false);

function shepower_reg_is_page(): bool {
    return is_page('register');
}

add_action('wp_enqueue_scripts', function () {
    if (!shepower_reg_is_page()) return;
    wp_register_style('shepower-reg', false, [], '1.0.0');
    wp_enqueue_style('shepower-reg');
    wp_add_inline_style('shepower-reg', shepower_reg_css());
    wp_register_script('shepower-reg', false, [], '1.0.0', true);
    wp_enqueue_script('shepower-reg');
    wp_add_inline_script('shepower-reg', 'window.SPREG=' . wp_json_encode([
        'live'     => (bool) SHEPOWER_REG_LIVE,
        'endpoint' => esc_url_raw(rest_url('shepower/v1/register')),
        'nonce'    => wp_create_nonce('wp_rest'),
    ]) . ';' . shepower_reg_js());
});

// Replace the page content with the app; the page itself keeps the theme header/footer.
add_filter('the_content', function ($content) {
    if (!shepower_reg_is_page() || !in_the_loop() || !is_main_query()) return $content;
    return shepower_reg_html();
}, 20);

