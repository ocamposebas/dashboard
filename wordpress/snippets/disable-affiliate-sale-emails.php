<?php

add_filter('option_wcusage_options', static function ($options) {
    if (is_array($options)) {
        $options['wcusage_field_email_enable'] = 0;
    }
    return $options;
});

// Also suppress direct dispatches that skip the plugin's notification setting.
add_action('wcusage_hook_new_order_affiliate_email_create', static function () {
    $hook = 'wcusage_hook_new_order_affiliate_email_create';
    $senders = array('wcusage_new_order_affiliate_email_create', 'p1mail_send_affiliate_referral_email');

    foreach ($senders as $sender) {
        $priority = has_action($hook, $sender);
        if (false !== $priority) {
            remove_action($hook, $sender, $priority);
        }
    }
}, PHP_INT_MIN, 0);
