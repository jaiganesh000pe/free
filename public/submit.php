<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=UTF-8');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode([
        'ok' => false,
        'error' => 'Method not allowed. Use POST.',
    ]);
    exit;
}

// Configuration — update these values before deploying to cPanel public_html
$toEmail = 'hello@webifc.example';
$whatsappNumber = '919876543210'; // Country code + digits only, no + or spaces
$whatsappWebhookUrl = ''; // Optional WhatsApp Cloud API / Twilio / CallMeBot endpoint
$brandName = 'Web IFC';

$rawInput = file_get_contents('php://input');
$payload = [];
if (is_string($rawInput) && $rawInput !== '') {
    $decoded = json_decode($rawInput, true);
    if (is_array($decoded)) {
        $payload = $decoded;
    }
}
if (empty($payload)) {
    $payload = $_POST;
}

$budgetRaw = isset($payload['budget']) ? trim((string)$payload['budget']) : '';
$emailRaw = isset($payload['email']) ? trim((string)$payload['email']) : '';
$mobileRaw = isset($payload['mobile']) ? trim((string)$payload['mobile']) : '';
$brandRaw = isset($payload['brand']) ? trim((string)$payload['brand']) : $brandName;

$budget = htmlspecialchars(preg_replace('/[\r\n]+/', ' ', $budgetRaw) ?? '', ENT_QUOTES, 'UTF-8');
$emailClean = filter_var($emailRaw, FILTER_SANITIZE_EMAIL);
$email = is_string($emailClean) ? $emailClean : '';
$mobileDigits = preg_replace('/[^0-9+]/', '', $mobileRaw) ?? '';
$mobile = htmlspecialchars($mobileDigits, ENT_QUOTES, 'UTF-8');
$brand = htmlspecialchars(preg_replace('/[\r\n]+/', ' ', $brandRaw) ?? $brandName, ENT_QUOTES, 'UTF-8');

if ($budget === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen(preg_replace('/\D/', '', $mobileDigits) ?? '') < 7) {
    http_response_code(422);
    echo json_encode([
        'ok' => false,
        'error' => 'Please provide a valid budget, email ID, and mobile number.',
    ]);
    exit;
}

$timestamp = gmdate('Y-m-d H:i:s') . ' UTC';
$summaryText = implode("\n", [
    "New Lead — {$brand}",
    "Budget: {$budget}",
    "Email ID: {$email}",
    "Mobile: {$mobile}",
    "Submitted: {$timestamp}",
]);

// 1. cPanel PHP mail() notification fallback
$subject = "[{$brand}] New Budget Lead: {$budget}";
$host = $_SERVER['HTTP_HOST'] ?? 'webifc.local';
$safeHost = preg_replace('/[^a-zA-Z0-9.-]/', '', $host) ?: 'webifc.local';
$headers = [
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    "From: {$brand} <noreply@{$safeHost}>",
    "Reply-To: {$email}",
    'X-Mailer: PHP/' . phpversion(),
];

$mailSent = @mail($toEmail, $subject, $summaryText, implode("\r\n", $headers));

// 2. Backup append-only log outside web root if possible, else protected leads.log
$privateDir = dirname(__DIR__) . '/private';
$logPath = is_dir($privateDir) && is_writable($privateDir)
    ? $privateDir . '/webifc-leads.log'
    : __DIR__ . '/leads.log';

$logLine = json_encode([
    'timestamp' => $timestamp,
    'brand' => $brandRaw,
    'budget' => $budgetRaw,
    'email' => $email,
    'mobile' => $mobileDigits,
]) . "\n";

if (is_writable(dirname($logPath))) {
    @file_put_contents($logPath, $logLine, FILE_APPEND | LOCK_EX);
}

// 3. Optional server-side WhatsApp webhook trigger
$webhookDispatched = false;
if ($whatsappWebhookUrl !== '' && function_exists('curl_init')) {
    $ch = curl_init($whatsappWebhookUrl);
    if ($ch !== false) {
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 5,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
            CURLOPT_POSTFIELDS => json_encode([
                'brand' => $brandRaw,
                'budget' => $budgetRaw,
                'email' => $email,
                'mobile' => $mobileDigits,
                'message' => $summaryText,
                'timestamp' => $timestamp,
            ]),
        ]);
        @curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        $webhookDispatched = ($status >= 200 && $status < 300);
    }
}

$waDigits = preg_replace('/\D/', '', $whatsappNumber) ?? '';
$waUrl = 'https://wa.me/' . $waDigits . '?text=' . rawurlencode($summaryText);

echo json_encode([
    'ok' => true,
    'mail_sent' => $mailSent,
    'webhook_dispatched' => $webhookDispatched,
    'wa_url' => $waUrl,
]);
