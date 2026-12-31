<?php
require __DIR__ . '/common.php';

try {
    $pdo = getDatabase();
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS sales (
            id TEXT PRIMARY KEY,
            number INTEGER NOT NULL UNIQUE,
            customer TEXT NOT NULL,
            payment TEXT NOT NULL,
            subtotal REAL NOT NULL,
            discount REAL NOT NULL,
            vat REAL NOT NULL,
            tax_inclusive INTEGER NOT NULL DEFAULT 0,
            total REAL NOT NULL,
            project_id TEXT,
            branch_id TEXT,
            cash_received REAL,
            phone TEXT,
            reference TEXT,
            cashier TEXT NOT NULL DEFAULT \'Unknown\',
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sale_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sale_id TEXT NOT NULL,
            product_id TEXT NOT NULL,
            name TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            price REAL NOT NULL,
            cost_at_sale REAL NOT NULL DEFAULT 0,
            subtotal REAL NOT NULL,
            FOREIGN KEY(sale_id) REFERENCES sales(id)
        )'
    );
    $saleColumns = array_column($pdo->query('PRAGMA table_info(sales)')->fetchAll(), 'name');
    if (!in_array('cashier', $saleColumns, true)) {
        $pdo->exec("ALTER TABLE sales ADD COLUMN cashier TEXT NOT NULL DEFAULT 'Unknown'");
    }
    if (!in_array('tax_inclusive', $saleColumns, true)) {
        $pdo->exec('ALTER TABLE sales ADD COLUMN tax_inclusive INTEGER NOT NULL DEFAULT 0');
    }
    if (!in_array('project_id', $saleColumns, true)) {
        $pdo->exec('ALTER TABLE sales ADD COLUMN project_id TEXT');
    }
    if (!in_array('branch_id', $saleColumns, true)) {
        $pdo->exec('ALTER TABLE sales ADD COLUMN branch_id TEXT');
    }
    $pdo->exec("UPDATE sales SET project_id = 'project-default' WHERE project_id IS NULL");
    $pdo->exec("UPDATE sales SET branch_id = 'branch-nairobi-hq' WHERE branch_id IS NULL");
    $context = requireBranchContext($pdo);
    $itemColumns = array_column($pdo->query('PRAGMA table_info(sale_items)')->fetchAll(), 'name');
    if (!in_array('cost_at_sale', $itemColumns, true)) {
        $pdo->exec('ALTER TABLE sale_items ADD COLUMN cost_at_sale REAL NOT NULL DEFAULT 0');
    }
    if (!in_array('tax_rate', $itemColumns, true)) {
        $pdo->exec('ALTER TABLE sale_items ADD COLUMN tax_rate REAL NOT NULL DEFAULT 16');
    }

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $requestedSaleId = trim((string) ($_GET['id'] ?? ''));
        if ($requestedSaleId !== '') {
            $saleStatement = $pdo->prepare(
                'SELECT * FROM sales WHERE project_id = :project_id AND branch_id = :branch_id AND id = :id'
            );
            $saleStatement->execute([
                ':project_id' => $context['project_id'],
                ':branch_id' => $context['branch_id'],
                ':id' => $requestedSaleId,
            ]);
            $sale = $saleStatement->fetch();
            if ($sale) {
                $itemQuery = $pdo->prepare(
                    'SELECT product_id, name, quantity, price, cost_at_sale, tax_rate, subtotal FROM sale_items WHERE sale_id = :sale_id'
                );
                $itemQuery->execute([':sale_id' => $sale['id']]);
                $sale['items'] = $itemQuery->fetchAll();
            }
            jsonResponse(['sale' => $sale ?: null]);
        }
        $projectScope = ($_GET['scope'] ?? '') === 'project';
        $hasDateRange = isset($_GET['from']) || isset($_GET['to']);
        if ($hasDateRange) {
            $from = (string) ($_GET['from'] ?? '');
            $to = (string) ($_GET['to'] ?? '');
            $timezone = new DateTimeZone('Africa/Nairobi');
            $fromDate = DateTimeImmutable::createFromFormat('!Y-m-d', $from, $timezone);
            $toDate = DateTimeImmutable::createFromFormat('!Y-m-d', $to, $timezone);
            if (!$fromDate || !$toDate
                || $fromDate->format('Y-m-d') !== $from
                || $toDate->format('Y-m-d') !== $to
                || $from > $to) {
                jsonResponse(['message' => 'Select a valid sales date range'], 422);
            }
            $fromUtc = $fromDate->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
            $toUtc = $toDate->modify('+1 day')->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
            $salesStatement = $pdo->prepare(
                'SELECT * FROM sales
                 WHERE project_id = :project_id AND branch_id = :branch_id
                   AND datetime(created_at) >= datetime(:from_date)
                   AND datetime(created_at) < datetime(:to_date)
                 ORDER BY created_at ASC'
            );
        } else {
            $salesStatement = $pdo->prepare($projectScope
                ? 'SELECT s.*, b.name AS branch_name
                   FROM sales s LEFT JOIN branches b ON b.id = s.branch_id
                   WHERE s.project_id = :project_id ORDER BY s.number DESC LIMIT 2000'
                : 'SELECT * FROM sales WHERE project_id = :project_id AND branch_id = :branch_id ORDER BY number DESC LIMIT 500');
        }
        $params = [':project_id' => $context['project_id']];
        if (!$projectScope || $hasDateRange) {
            $params[':branch_id'] = $context['branch_id'];
        }
        if ($hasDateRange) {
            $params[':from_date'] = $fromUtc;
            $params[':to_date'] = $toUtc;
        }
        $salesStatement->execute($params);
        $sales = $salesStatement->fetchAll();
        $itemQuery = $pdo->prepare(
            'SELECT product_id, name, quantity, price, cost_at_sale, tax_rate, subtotal FROM sale_items WHERE sale_id = :sale_id'
        );
        foreach ($sales as &$sale) {
            $itemQuery->execute([':sale_id' => $sale['id']]);
            $sale['items'] = $itemQuery->fetchAll();
        }
        unset($sale);
        jsonResponse(['sales' => $sales]);
    }

    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        jsonResponse(['message' => 'Method not allowed'], 405);
    }

    $body = json_decode(file_get_contents('php://input'), true);
    if (!is_array($body) || !isset($body['id']) || !is_array($body['items']) || !$body['items']) {
        jsonResponse(['message' => 'A completed sale must have an id and at least one item'], 400);
    }

    $saleId = trim((string) $body['id']);
    $payment = (string) ($body['payment'] ?? '');
    $allowedPayments = ['Cash', 'M-Pesa', 'Card', 'Split'];
    if ($saleId === '' || !in_array($payment, $allowedPayments, true)) {
        jsonResponse(['message' => 'Sale id or payment method is invalid'], 400);
    }
    if ($payment === 'Cash' && (!isset($body['cash_received']) || !is_numeric($body['cash_received']))) {
        jsonResponse(['message' => 'Cash received is required'], 422);
    }
    if ($payment === 'M-Pesa' && !preg_match('/^254[17][0-9]{8}$/', (string) ($body['phone'] ?? ''))) {
        jsonResponse(['message' => 'A valid Kenyan mobile number is required'], 422);
    }
    if (in_array($payment, ['Card', 'Split'], true) && strlen(trim((string) ($body['reference'] ?? ''))) < 4) {
        jsonResponse(['message' => 'A payment reference is required'], 422);
    }

    $vatRate = (float) $context['vat_rate'];
    $discount = filter_var($body['discount'] ?? null, FILTER_VALIDATE_FLOAT);
    if ($vatRate < 0 || $vatRate > 100 || $discount === false || $discount < 0) {
        jsonResponse(['message' => 'VAT or discount value is invalid'], 422);
    }
    $branchSettings = json_decode((string) $context['settings_json'], true);
    $sellingMode = is_array($branchSettings) ? (string) ($branchSettings['posSettings']['sellingMode'] ?? 'retail') : 'retail';
    $weightMode = $sellingMode === 'weight';
    $customMode = $sellingMode === 'custom';

    $pdo->beginTransaction();
    $duplicate = $pdo->prepare('SELECT number FROM sales WHERE id = :id');
    $duplicate->execute([':id' => $saleId]);
    if ($duplicate->fetch()) {
        $pdo->rollBack();
        jsonResponse(['message' => 'This sale has already been recorded'], 409);
    }

    $lines = [];
    $subtotal = 0.0;
    $productQuery = $pdo->prepare(
        'SELECT p.id, p.name, p.tax_rate, bp.price, bp.cost, bp.stock
         FROM products p JOIN branch_products bp ON bp.product_id = p.id
         WHERE p.id = :id AND bp.branch_id = :branch_id'
    );
    foreach ($body['items'] as $item) {
        if (!is_array($item) || !isset($item['product_id'], $item['quantity'])) {
            $pdo->rollBack();
            jsonResponse(['message' => 'Sale item is missing its product or quantity'], 422);
        }
        $productId = (string) $item['product_id'];
        $quantity = filter_var($item['quantity'], FILTER_VALIDATE_FLOAT);
        if ($productId === '' || $quantity === false || $quantity <= 0 || (!$weightMode && floor($quantity) !== $quantity)) {
            $pdo->rollBack();
            jsonResponse(['message' => 'Sale item quantity is invalid'], 422);
        }

        $customItem = filter_var($item['custom_item'] ?? false, FILTER_VALIDATE_BOOLEAN);
        if ($customItem) {
            if (!$customMode) {
                $pdo->rollBack();
                jsonResponse(['message' => 'Custom items are only available in Custom Cart mode'], 422);
            }
            $name = trim((string) ($item['name'] ?? ''));
            $price = filter_var($item['price'] ?? null, FILTER_VALIDATE_FLOAT);
            $taxRate = filter_var($item['tax_rate'] ?? $vatRate, FILTER_VALIDATE_FLOAT);
            if ($name === '' || $price === false || $price <= 0 || $taxRate === false || $taxRate < 0 || $taxRate > 100) {
                $pdo->rollBack();
                jsonResponse(['message' => 'Custom item name, price, or tax rate is invalid'], 422);
            }
            if (filter_var($item['catalog_item'] ?? false, FILTER_VALIDATE_BOOLEAN)) {
                $catalogQuery = $pdo->prepare(
                    'SELECT p.name, p.tax_rate, bp.price FROM products p
                     JOIN branch_products bp ON bp.product_id = p.id
                     WHERE p.id = :id AND bp.branch_id = :branch_id AND p.category = \'Custom items\''
                );
                $catalogQuery->execute([':id' => $productId, ':branch_id' => $context['branch_id']]);
                $catalogItem = $catalogQuery->fetch();
                if (!$catalogItem) {
                    $pdo->rollBack();
                    jsonResponse(['message' => 'Saved custom item is not available in this branch'], 409);
                }
                $name = (string) $catalogItem['name'];
                $price = (float) $catalogItem['price'];
                if ($catalogItem['tax_rate'] !== null) {
                    $taxRate = (float) $catalogItem['tax_rate'];
                }
            }
            $lineSubtotal = $price * $quantity;
            $subtotal += $lineSubtotal;
            $lines[] = [
                'product_id' => $productId,
                'name' => $name,
                'quantity' => $quantity,
                'price' => $price,
                'cost_at_sale' => 0,
                'tax_rate' => $taxRate,
                'subtotal' => $lineSubtotal,
                'stock_after' => null,
                'custom_item' => true,
            ];
            continue;
        }

        $productQuery->execute([':id' => $productId, ':branch_id' => $context['branch_id']]);
        $product = $productQuery->fetch();
        if (!$product) {
            $pdo->rollBack();
            jsonResponse(['message' => 'A product in this sale no longer exists'], 409);
        }
        if ((float) $product['stock'] < $quantity) {
            $pdo->rollBack();
            jsonResponse(['message' => $product['name'] . ' does not have enough stock'], 409);
        }

        $price = (float) $product['price'];
        $lineSubtotal = $price * $quantity;
        $subtotal += $lineSubtotal;
        $lines[] = [
            'product_id' => $productId,
            'name' => $product['name'],
            'quantity' => $quantity,
            'price' => $price,
            'cost_at_sale' => (float) $product['cost'],
            'tax_rate' => $product['tax_rate'] === null ? $vatRate : (float) $product['tax_rate'],
            'subtotal' => $lineSubtotal,
            'stock_after' => (float) $product['stock'] - $quantity,
            'custom_item' => false,
        ];
    }

    if ($discount > $subtotal) {
        $pdo->rollBack();
        jsonResponse(['message' => 'Discount cannot exceed the sale subtotal'], 422);
    }

    $taxInclusive = (bool) $context['tax_inclusive'];
    $taxable = $subtotal - $discount;
    $vat = 0.0;
    foreach ($lines as $line) {
        $lineTaxable = $subtotal > 0
            ? $line['subtotal'] - $discount * $line['subtotal'] / $subtotal
            : 0;
        $rate = $line['tax_rate'];
        $vat += $taxInclusive
            ? $lineTaxable * $rate / (100 + $rate)
            : $lineTaxable * $rate / 100;
    }
    $total = $taxInclusive ? $taxable : $taxable + $vat;
    $cashReceived = $payment === 'Cash' ? (float) $body['cash_received'] : null;
    if ($payment === 'Cash' && $cashReceived < $total) {
        $pdo->rollBack();
        jsonResponse(['message' => 'Cash received is less than the amount due'], 422);
    }

    $number = (int) $pdo->query('SELECT COALESCE(MAX(number), 1047) + 1 FROM sales')->fetchColumn();
    $saleStatement = $pdo->prepare(
        'INSERT INTO sales (id, number, customer, payment, subtotal, discount, vat, tax_inclusive, total, project_id, branch_id, cash_received, phone, reference, cashier, created_at)
         VALUES (:id, :number, :customer, :payment, :subtotal, :discount, :vat, :tax_inclusive, :total, :project_id, :branch_id, :cash_received, :phone, :reference, :cashier, :created_at)'
    );
    $saleStatement->execute([
        ':id' => $saleId,
        ':number' => $number,
        ':customer' => (string) ($body['customer'] ?? 'Walk-in customer'),
        ':payment' => $payment,
        ':subtotal' => $subtotal,
        ':discount' => $discount,
        ':vat' => $vat,
        ':tax_inclusive' => $taxInclusive ? 1 : 0,
        ':total' => $total,
        ':project_id' => $context['project_id'],
        ':branch_id' => $context['branch_id'],
        ':cash_received' => $cashReceived,
        ':phone' => $body['phone'] ?? null,
        ':reference' => $body['reference'] ?? null,
        ':cashier' => trim((string) ($body['cashier'] ?? 'Unknown')),
        ':created_at' => gmdate('Y-m-d H:i:s'),
    ]);

    $itemStatement = $pdo->prepare(
        'INSERT INTO sale_items (sale_id, product_id, name, quantity, price, cost_at_sale, tax_rate, subtotal)
         VALUES (:sale_id, :product_id, :name, :quantity, :price, :cost_at_sale, :tax_rate, :subtotal)'
    );
    $stockStatement = $pdo->prepare(
        'UPDATE branch_products SET stock = stock - :quantity
         WHERE product_id = :id AND branch_id = :branch_id AND stock >= :quantity'
    );
    foreach ($lines as $line) {
        $itemStatement->execute([
            ':sale_id' => $saleId,
            ':product_id' => $line['product_id'],
            ':name' => $line['name'],
            ':quantity' => $line['quantity'],
            ':price' => $line['price'],
            ':cost_at_sale' => $line['cost_at_sale'],
            ':tax_rate' => $line['tax_rate'],
            ':subtotal' => $line['subtotal'],
        ]);
        if ($line['custom_item']) {
            continue;
        }
        $stockStatement->execute([
            ':quantity' => $line['quantity'],
            ':id' => $line['product_id'],
            ':branch_id' => $context['branch_id'],
        ]);
        if ($stockStatement->rowCount() !== 1) {
            $pdo->rollBack();
            jsonResponse(['message' => $line['name'] . ' stock changed before checkout'], 409);
        }
    }

    $pdo->commit();
    jsonResponse([
        'status' => 'completed',
        'id' => $saleId,
        'number' => $number,
        'subtotal' => $subtotal,
        'discount' => $discount,
        'vat' => $vat,
        'tax_inclusive' => $taxInclusive,
        'total' => $total,
        'cash_received' => $cashReceived,
        'project_id' => $context['project_id'],
        'branch_id' => $context['branch_id'],
        'change' => $cashReceived === null ? 0 : $cashReceived - $total,
        'items' => $lines,
        'cashier' => (string) ($body['cashier'] ?? 'Unknown'),
    ], 201);
} catch (Throwable $error) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    error_log($error->getMessage());
    jsonResponse(['message' => 'Unable to save the sale. Please try again.'], 500);
}
