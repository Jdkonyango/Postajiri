<?php
require __DIR__ . '/common.php';

try {
    $pdo = getDatabase();
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS operating_expenses (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            branch_id TEXT NOT NULL,
            description TEXT NOT NULL,
            category TEXT NOT NULL,
            amount REAL NOT NULL CHECK (amount > 0),
            expense_date TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS operating_expenses_scope_date_idx
            ON operating_expenses (project_id, branch_id, expense_date)'
    );
    $context = requireBranchContext($pdo);

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $from = (string) ($_GET['from'] ?? '');
        $to = (string) ($_GET['to'] ?? '');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from)
            || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)
            || $from > $to) {
            jsonResponse(['message' => 'Select a valid expense date range'], 422);
        }
        $statement = $pdo->prepare(
            'SELECT id, project_id, branch_id, description, category, amount, expense_date, created_at
             FROM operating_expenses
             WHERE project_id = :project_id AND branch_id = :branch_id
               AND expense_date >= :from_date AND expense_date <= :to_date
             ORDER BY expense_date DESC, created_at DESC'
        );
        $statement->execute([
            ':project_id' => $context['project_id'],
            ':branch_id' => $context['branch_id'],
            ':from_date' => $from,
            ':to_date' => $to,
        ]);
        jsonResponse(['expenses' => $statement->fetchAll()]);
    }

    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        jsonResponse(['message' => 'Method not allowed'], 405);
    }

    $body = json_decode(file_get_contents('php://input'), true);
    if (!is_array($body)) {
        jsonResponse(['message' => 'Invalid JSON body'], 400);
    }
    $description = trim((string) ($body['description'] ?? ''));
    $category = trim((string) ($body['category'] ?? ''));
    $amount = filter_var($body['amount'] ?? null, FILTER_VALIDATE_FLOAT);
    $expenseDate = (string) ($body['expense_date'] ?? '');
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $expenseDate);
    $descriptionLength = preg_match_all('/./us', $description);
    $categoryLength = preg_match_all('/./us', $category);
    if ($descriptionLength === false || $descriptionLength < 1 || $descriptionLength > 160
        || $categoryLength === false || $categoryLength < 1 || $categoryLength > 60
        || $amount === false || $amount <= 0
        || !$date || $date->format('Y-m-d') !== $expenseDate) {
        jsonResponse(['message' => 'Enter a description, category, positive amount, and valid date'], 422);
    }

    $id = 'expense-' . bin2hex(random_bytes(12));
    $createdAt = gmdate('Y-m-d H:i:s');
    $statement = $pdo->prepare(
        'INSERT INTO operating_expenses
            (id, project_id, branch_id, description, category, amount, expense_date, created_at)
         VALUES
            (:id, :project_id, :branch_id, :description, :category, :amount, :expense_date, :created_at)'
    );
    $statement->execute([
        ':id' => $id,
        ':project_id' => $context['project_id'],
        ':branch_id' => $context['branch_id'],
        ':description' => $description,
        ':category' => $category,
        ':amount' => round((float) $amount, 2),
        ':expense_date' => $expenseDate,
        ':created_at' => $createdAt,
    ]);
    jsonResponse([
        'id' => $id,
        'project_id' => $context['project_id'],
        'branch_id' => $context['branch_id'],
        'description' => $description,
        'category' => $category,
        'amount' => round((float) $amount, 2),
        'expense_date' => $expenseDate,
        'created_at' => $createdAt,
    ], 201);
} catch (Throwable $error) {
    error_log($error->getMessage());
    jsonResponse(['message' => 'Unable to load or save expenses. Please try again.'], 500);
}
