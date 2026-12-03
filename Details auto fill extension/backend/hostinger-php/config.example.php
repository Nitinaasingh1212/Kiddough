<?php
/**
 * SmartFill Hostinger Database Configuration
 *
 * 1. Copy this file to `config.php` in the same folder on Hostinger.
 * 2. Fill in your Hostinger MySQL credentials from hPanel -> Databases -> Management.
 * 3. Set a strong random API_TOKEN and paste the same token into the SmartFill Dashboard -> Database Sync tab.
 */

return [
    'DB_HOST' => 'localhost',
    'DB_PORT' => '3306',
    'DB_NAME' => 'YOUR_HOSTINGER_DB_NAME',
    'DB_USER' => 'YOUR_HOSTINGER_DB_USER',
    'DB_PASS' => 'YOUR_HOSTINGER_DB_PASSWORD',
    'API_TOKEN' => 'CHANGE_THIS_TO_A_LONG_RANDOM_SECRET_TOKEN',
    'ALLOWED_ORIGIN' => '*'
];
