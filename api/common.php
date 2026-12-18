<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: http://127.0.0.1:5173');
header('Access-Control-Allow-Headers: Content-Type, X-Tajiri-Project, X-Tajiri-Branch');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function jsonResponse(mixed $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function getDatabase(): PDO
{
    $directory = __DIR__ . '/data';
    if (!is_dir($directory)) {
        mkdir($directory, 0777, true);
    }

    $pdo = new PDO('sqlite:' . $directory . '/tajiri.db');
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $pdo->exec('PRAGMA foreign_keys = ON');
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS products (
            id TEXT PRIMARY KEY,
            sku TEXT,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            price REAL NOT NULL,
            cost REAL NOT NULL,
            tax_rate REAL,
            stock INTEGER NOT NULL,
            barcode TEXT
        )'
    );
    $productColumns = array_column($pdo->query('PRAGMA table_info(products)')->fetchAll(), 'name');
    if (!in_array('tax_rate', $productColumns, true)) {
        $pdo->exec('ALTER TABLE products ADD COLUMN tax_rate REAL');
    }

    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            currency TEXT NOT NULL DEFAULT \'KSh\',
            vat_rate REAL NOT NULL DEFAULT 16,
            tax_inclusive INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS branches (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            name TEXT NOT NULL,
            station_code TEXT NOT NULL,
            settings_json TEXT NOT NULL DEFAULT \'{}\',
            created_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id),
            UNIQUE(project_id, station_code)
        );
        CREATE TABLE IF NOT EXISTS branch_products (
            branch_id TEXT NOT NULL,
            product_id TEXT NOT NULL,
            price REAL NOT NULL,
            cost REAL NOT NULL,
            stock INTEGER NOT NULL,
            PRIMARY KEY(branch_id, product_id),
            FOREIGN KEY(branch_id) REFERENCES branches(id),
            FOREIGN KEY(product_id) REFERENCES products(id)
        );
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY,
            applied_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS branch_products_product_idx ON branch_products(product_id);
        INSERT OR IGNORE INTO projects (id, name, currency, vat_rate, tax_inclusive, created_at)
            VALUES (\'project-default\', \'Tajiri Minimart\', \'KSh\', 16, 0, CURRENT_TIMESTAMP);
        INSERT OR IGNORE INTO branches (id, project_id, name, station_code, created_at)
            VALUES (\'branch-nairobi-hq\', \'project-default\', \'Nairobi HQ\', \'POS-01\', CURRENT_TIMESTAMP)'
    );
    $migration = $pdo->query("SELECT 1 FROM schema_migrations WHERE version = 'branch-products-v1'")->fetchColumn();
    if (!$migration) {
        $pdo->beginTransaction();
        $pdo->exec(
            "INSERT OR IGNORE INTO branch_products (branch_id, product_id, price, cost, stock)
             SELECT 'branch-nairobi-hq', id, price, cost, stock FROM products"
        );
        $statement = $pdo->prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (:version, CURRENT_TIMESTAMP)');
        $statement->execute([':version' => 'branch-products-v1']);
        $pdo->commit();
    }
    return $pdo;
}

function requireBranchContext(PDO $pdo): array
{
    $projectId = trim((string) ($_SERVER['HTTP_X_TAJIRI_PROJECT'] ?? 'project-default'));
    $branchId = trim((string) ($_SERVER['HTTP_X_TAJIRI_BRANCH'] ?? 'branch-nairobi-hq'));
    if ($projectId === '' || $branchId === '') {
        jsonResponse(['message' => 'An active project and branch are required'], 400);
    }

    $statement = $pdo->prepare(
        'SELECT p.id AS project_id, p.name AS project_name, p.currency, p.vat_rate, p.tax_inclusive,
                b.id AS branch_id, b.name AS branch_name, b.station_code, b.settings_json
         FROM projects p JOIN branches b ON b.project_id = p.id
         WHERE p.id = :project_id AND b.id = :branch_id'
    );
    $statement->execute([':project_id' => $projectId, ':branch_id' => $branchId]);
    $context = $statement->fetch();
    if (!$context) {
        jsonResponse(['message' => 'The selected branch does not belong to this project'], 404);
    }
    return $context;
}
