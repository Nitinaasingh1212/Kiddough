<?php
declare(strict_types=1);

/**
 * SmartFill – Universal Smart Autofill
 * Hostinger PHP + MySQL PDO Sync API
 */

$configPath = __DIR__ . '/config.php';
if (!file_exists($configPath)) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'ok' => false,
        'error' => 'Missing config.php. Copy config.example.php to config.php and set your Hostinger DB credentials.'
    ]);
    exit;
}

$config = require $configPath;
$allowedOrigin = $config['ALLOWED_ORIGIN'] ?? '*';

header('Access-Control-Allow-Origin: ' . $allowedOrigin);
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function sendJson(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE);
    exit;
}

function getBearerToken(): string {
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (!$header && function_exists('apache_request_headers')) {
        $headers = apache_request_headers();
        foreach ($headers as $key => $val) {
            if (strtolower((string)$key) === 'authorization') {
                $header = (string)$val;
                break;
            }
        }
    }
    if (preg_match('/Bearer\s+(.+)$/i', trim((string)$header), $matches)) {
        return trim($matches[1]);
    }
    return '';
}

$expectedToken = (string)($config['API_TOKEN'] ?? '');
$providedToken = getBearerToken();

if ($expectedToken === '' || $expectedToken === 'CHANGE_THIS_TO_A_LONG_RANDOM_SECRET_TOKEN') {
    sendJson(500, ['ok' => false, 'error' => 'Server API_TOKEN is not configured in config.php']);
}

if ($providedToken === '' || !hash_equals($expectedToken, $providedToken)) {
    sendJson(401, ['ok' => false, 'error' => 'Unauthorized: invalid or missing Bearer API token']);
}

function isForbiddenCredentialKey(string $key): bool {
    $spaced = strtolower(trim(preg_replace('/[^a-zA-Z0-9]+/', ' ', preg_replace('/([a-z])([A-Z])/', '$1 $2', $key))));
    if ($spaced === '') return false;
    if (preg_match('/\b(shipping|postal\s*pin|pin\s*code|pincode|designation|signatory)\b/i', $spaced)) {
        return false;
    }
    return (bool)preg_match('/\b(password|passwd|passcode|otp|2fa|mfa|mpin|upipin|atmpin|pin|cvv|cvc|cvv2|signature|esign|esignature|captcha|recaptcha|hcaptcha|turnstile|secret|token)\b/i', $spaced);
}

function sanitizeProfileData(array $data): array {
    $clean = [];
    foreach ($data as $key => $value) {
        $keyStr = (string)$key;
        if ($keyStr === 'customFields' && is_array($value)) {
            $custom = [];
            foreach ($value as $item) {
                if (!is_array($item)) continue;
                $label = trim((string)($item['label'] ?? ''));
                if ($label === '' || isForbiddenCredentialKey($label)) continue;
                $custom[] = [
                    'id' => (string)($item['id'] ?? ''),
                    'label' => $label,
                    'value' => trim((string)($item['value'] ?? ''))
                ];
            }
            $clean['customFields'] = $custom;
            continue;
        }
        if ($keyStr === 'hiddenFields' && is_array($value)) {
            $clean['hiddenFields'] = array_values(array_unique(array_map('strval', $value)));
            continue;
        }
        if ($keyStr === 'fieldLabels' && is_array($value)) {
            $labels = [];
            foreach ($value as $fKey => $fLabel) {
                $labelStr = trim((string)$fLabel);
                if ($labelStr !== '' && !isForbiddenCredentialKey($labelStr)) {
                    $labels[(string)$fKey] = $labelStr;
                }
            }
            $clean['fieldLabels'] = $labels;
            continue;
        }
        if (isForbiddenCredentialKey($keyStr)) {
            continue;
        }
        $clean[$keyStr] = is_string($value) ? trim($value) : $value;
    }
    return $clean;
}

try {
    $dsn = sprintf(
        'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
        $config['DB_HOST'] ?? 'localhost',
        $config['DB_PORT'] ?? '3306',
        $config['DB_NAME'] ?? ''
    );
    $pdo = new PDO($dsn, (string)($config['DB_USER'] ?? ''), (string)($config['DB_PASS'] ?? ''), [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false
    ]);
} catch (Throwable $e) {
    error_log('SmartFill DB connection failed: ' . $e->getMessage());
    sendJson(500, ['ok' => false, 'error' => 'Database connection failed. Check DB_* values in config.php.']);
}

$resource = (string)($_GET['resource'] ?? '');
$method = $_SERVER['REQUEST_METHOD'];

if ($resource === 'health' && $method === 'GET') {
    $pdo->query('SELECT 1');
    sendJson(200, ['ok' => true, 'database' => 'connected', 'timestamp' => gmdate('c')]);
}

if ($resource === 'profiles' && $method === 'GET') {
    $stmt = $pdo->query('SELECT id, profile_name, is_active, profile_data, updated_at FROM smartfill_profiles ORDER BY updated_at ASC');
    $rows = $stmt->fetchAll();
    $profiles = [];
    $activeProfileId = null;

    foreach ($rows as $row) {
        $decoded = json_decode((string)$row['profile_data'], true);
        if (!is_array($decoded)) $decoded = [];
        if ((int)$row['is_active'] === 1) {
            $activeProfileId = (string)$row['id'];
        }
        $profiles[] = [
            'id' => (string)$row['id'],
            'name' => (string)$row['profile_name'],
            'data' => sanitizeProfileData($decoded),
            'updatedAt' => (string)$row['updated_at']
        ];
    }

    if ($activeProfileId === null && count($profiles) > 0) {
        $activeProfileId = $profiles[0]['id'];
    }

    sendJson(200, ['ok' => true, 'activeProfileId' => $activeProfileId, 'profiles' => $profiles]);
}

if ($resource === 'profiles' && $method === 'POST') {
    $body = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($body) || !isset($body['profiles']) || !is_array($body['profiles'])) {
        sendJson(400, ['ok' => false, 'error' => 'Invalid payload: expected { activeProfileId, profiles }']);
    }

    $activeProfileId = (string)($body['activeProfileId'] ?? '');
    $profiles = $body['profiles'];

    $pdo->beginTransaction();
    try {
        $ids = [];
        $upsert = $pdo->prepare(
            'INSERT INTO smartfill_profiles (id, profile_name, is_active, profile_data)
             VALUES (:id, :profile_name, :is_active, :profile_data)
             ON DUPLICATE KEY UPDATE
               profile_name = VALUES(profile_name),
               is_active = VALUES(is_active),
               profile_data = VALUES(profile_data)'
        );

        foreach ($profiles as $profile) {
            if (!is_array($profile) || empty($profile['id'])) continue;
            $id = substr((string)$profile['id'], 0, 100);
            $name = substr(trim((string)($profile['name'] ?? 'Default Profile')), 0, 150);
            $data = sanitizeProfileData(is_array($profile['data'] ?? null) ? $profile['data'] : []);
            $isActive = ($id === $activeProfileId) ? 1 : 0;

            $upsert->execute([
                ':id' => $id,
                ':profile_name' => $name ?: 'Default Profile',
                ':is_active' => $isActive,
                ':profile_data' => json_encode($data, JSON_UNESCAPED_UNICODE)
            ]);
            $ids[] = $id;
        }

        if (count($ids) > 0) {
            $placeholders = implode(',', array_fill(0, count($ids), '?'));
            $del = $pdo->prepare("DELETE FROM smartfill_profiles WHERE id NOT IN ($placeholders)");
            $del->execute($ids);
        }

        $pdo->commit();
        sendJson(200, ['ok' => true, 'savedProfiles' => count($ids)]);
    } catch (Throwable $e) {
        $pdo->rollBack();
        error_log('SmartFill save profiles failed: ' . $e->getMessage());
        sendJson(500, ['ok' => false, 'error' => 'Failed to save profiles.']);
    }
}

if ($resource === 'reports' && $method === 'GET') {
    $stmt = $pdo->query('SELECT report_json FROM smartfill_compatibility_reports ORDER BY updated_at DESC LIMIT 50');
    $rows = $stmt->fetchAll();
    $reports = [];
    foreach ($rows as $row) {
        $decoded = json_decode((string)$row['report_json'], true);
        if (is_array($decoded)) {
            $reports[] = $decoded;
        }
    }
    sendJson(200, ['ok' => true, 'reports' => $reports]);
}

if ($resource === 'reports' && $method === 'POST') {
    $body = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($body) || !isset($body['reports']) || !is_array($body['reports'])) {
        sendJson(400, ['ok' => false, 'error' => 'Invalid payload: expected { reports }']);
    }

    $upsert = $pdo->prepare(
        'INSERT INTO smartfill_compatibility_reports
           (hostname, form_name, adapter_name, total_detected, supported_count, unsupported_count, sensitive_excluded_count, average_confidence, status, errors_json, report_json)
         VALUES
           (:hostname, :form_name, :adapter_name, :total_detected, :supported_count, :unsupported_count, :sensitive_excluded_count, :average_confidence, :status, :errors_json, :report_json)
         ON DUPLICATE KEY UPDATE
           adapter_name = VALUES(adapter_name),
           total_detected = VALUES(total_detected),
           supported_count = VALUES(supported_count),
           unsupported_count = VALUES(unsupported_count),
           sensitive_excluded_count = VALUES(sensitive_excluded_count),
           average_confidence = VALUES(average_confidence),
           status = VALUES(status),
           errors_json = VALUES(errors_json),
           report_json = VALUES(report_json)'
    );

    $saved = 0;
    foreach ($body['reports'] as $report) {
        if (!is_array($report) || empty($report['hostname'])) continue;
        $upsert->execute([
            ':hostname' => substr((string)$report['hostname'], 0, 255),
            ':form_name' => substr((string)($report['formName'] ?? 'Web Form'), 0, 255),
            ':adapter_name' => substr((string)($report['adapterName'] ?? 'generic'), 0, 64),
            ':total_detected' => (int)($report['totalDetected'] ?? 0),
            ':supported_count' => (int)($report['supportedCount'] ?? 0),
            ':unsupported_count' => (int)($report['unsupportedCount'] ?? 0),
            ':sensitive_excluded_count' => (int)($report['sensitiveExcludedCount'] ?? 0),
            ':average_confidence' => (float)($report['averageConfidence'] ?? 0),
            ':status' => substr((string)($report['status'] ?? 'Testing Required'), 0, 64),
            ':errors_json' => json_encode($report['errors'] ?? [], JSON_UNESCAPED_UNICODE),
            ':report_json' => json_encode($report, JSON_UNESCAPED_UNICODE)
        ]);
        $saved++;
    }

    sendJson(200, ['ok' => true, 'savedReports' => $saved]);
}

sendJson(404, ['ok' => false, 'error' => 'Unknown resource or HTTP method']);
