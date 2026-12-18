<?php
require __DIR__ . '/common.php';

try {
    getDatabase();
    jsonResponse([
        'status' => 'ok',
        'service' => 'Tajiri POS PHP API',
        'database' => 'sqlite',
    ]);
} catch (Throwable $error) {
    jsonResponse(['status' => 'error', 'message' => $error->getMessage()], 500);
}
