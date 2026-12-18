<?php
require __DIR__ . '/common.php';

try {
    $pdo = getDatabase();
    $method = $_SERVER['REQUEST_METHOD'];
    $context = requireBranchContext($pdo);

    if ($method === 'GET') {
        $catalogOnly = ($_GET['catalog'] ?? '') === '1';
        $statement = $pdo->prepare($catalogOnly
            ? 'SELECT p.id, p.sku, p.name, p.category, p.barcode, p.tax_rate,
                      COALESCE(bp.price, p.price) AS price, COALESCE(bp.cost, p.cost) AS cost,
                      CASE WHEN bp.branch_id IS NULL THEN 0 ELSE bp.stock END AS stock,
                      CASE WHEN bp.branch_id IS NULL THEN 0 ELSE 1 END AS linked
               FROM products p LEFT JOIN branch_products bp ON bp.product_id = p.id AND bp.branch_id = :branch_id
               ORDER BY p.name'
            : 'SELECT p.id, p.sku, p.name, p.category, p.barcode, p.tax_rate, bp.price, bp.cost, bp.stock, 1 AS linked
               FROM products p JOIN branch_products bp ON bp.product_id = p.id
               WHERE bp.branch_id = :branch_id ORDER BY p.name');
        $statement->execute([':branch_id' => $context['branch_id']]);
        $rows = $statement->fetchAll();
        jsonResponse([
            'products' => array_map(static fn(array $row): array => [
                'id' => $row['id'],
                'sku' => $row['sku'] ?: '',
                'name' => $row['name'],
                'category' => $row['category'],
                'price' => (float) $row['price'],
                'cost' => (float) $row['cost'],
                'taxRate' => $row['tax_rate'] === null ? null : (float) $row['tax_rate'],
                'stock' => (float) $row['stock'],
                'barcode' => $row['barcode'] ?: '',
                'linked' => (bool) $row['linked'],
            ], $rows),
        ]);
    }

    if (!in_array($method, ['POST', 'PUT', 'DELETE'], true)) {
        jsonResponse(['message' => 'Method not allowed'], 405);
    }

    $body = json_decode(file_get_contents('php://input'), true);
    if (!is_array($body)) {
        jsonResponse(['message' => 'Invalid JSON body'], 400);
    }

    if ($method === 'DELETE') {
        $id = trim((string) ($body['id'] ?? ''));
        if ($id === '') {
            jsonResponse(['message' => 'Product id is required'], 422);
        }
        $statement = $pdo->prepare('DELETE FROM branch_products WHERE product_id = :id AND branch_id = :branch_id');
        $statement->execute([':id' => $id, ':branch_id' => $context['branch_id']]);
        if ($statement->rowCount() !== 1) {
            jsonResponse(['message' => 'Product not found'], 404);
        }
        jsonResponse(['status' => 'deleted', 'id' => $id]);
    }

    $id = trim((string) ($body['id'] ?? ''));
    $name = trim((string) ($body['name'] ?? ''));
    $category = trim((string) ($body['category'] ?? ''));
    $price = filter_var($body['price'] ?? null, FILTER_VALIDATE_FLOAT);
    $cost = filter_var($body['cost'] ?? 0, FILTER_VALIDATE_FLOAT);
    $stock = filter_var($body['stock'] ?? null, FILTER_VALIDATE_FLOAT);
    $taxRate = null;
    if (isset($body['tax_rate']) && $body['tax_rate'] !== '') {
        $taxRate = filter_var($body['tax_rate'], FILTER_VALIDATE_FLOAT);
    }
    if ($name === '' || $category === '' || $price === false || $price < 0 || $cost === false || $cost < 0 || $stock === false || $stock < 0 || ($taxRate !== null && ($taxRate === false || $taxRate < 0 || $taxRate > 100))) {
        jsonResponse(['message' => 'Product name, category, prices, and non-negative stock are required'], 422);
    }
    if ($method === 'PUT' && $id === '') {
        jsonResponse(['message' => 'Product id is required'], 422);
    }

    $values = [
        ':id' => $id !== '' ? $id : uniqid('product-', true),
        ':sku' => trim((string) ($body['sku'] ?? '')),
        ':name' => $name,
        ':category' => $category,
        ':price' => $price,
        ':cost' => $cost,
        ':tax_rate' => $taxRate,
        ':stock' => $stock,
        ':barcode' => trim((string) ($body['barcode'] ?? '')),
    ];

    if ($method === 'POST') {
        $statement = $pdo->prepare(
            'INSERT OR IGNORE INTO products (id, sku, name, category, price, cost, tax_rate, stock, barcode)
             VALUES (:id, :sku, :name, :category, :price, :cost, :tax_rate, 0, :barcode)'
        );
        $catalogValues = $values;
        unset($catalogValues[':stock']);
        $statement->execute($catalogValues);
        $branchStatement = $pdo->prepare(
            'INSERT OR IGNORE INTO branch_products (branch_id, product_id, price, cost, stock)
             VALUES (:branch_id, :product_id, :price, :cost, :stock)'
        );
        $branchStatement->execute([
            ':branch_id' => $context['branch_id'],
            ':product_id' => $values[':id'],
            ':price' => $values[':price'],
            ':cost' => $values[':cost'],
            ':stock' => $values[':stock'],
        ]);
        if ($branchStatement->rowCount() !== 1) {
            jsonResponse(['message' => 'Product is already linked to this branch'], 409);
        }
        jsonResponse(['status' => 'created', 'id' => $values[':id']], 201);
    }

    $statement = $pdo->prepare(
        'UPDATE products SET sku = :sku, name = :name, category = :category, tax_rate = :tax_rate,
         barcode = :barcode WHERE id = :id AND EXISTS (
           SELECT 1 FROM branch_products WHERE branch_products.product_id = products.id AND branch_id = :branch_id
         )'
    );
    $statement->execute([
        ':sku' => $values[':sku'],
        ':name' => $values[':name'],
        ':category' => $values[':category'],
        ':tax_rate' => $values[':tax_rate'],
        ':barcode' => $values[':barcode'],
        ':id' => $id,
        ':branch_id' => $context['branch_id'],
    ]);
    if ($statement->rowCount() !== 1) {
        $exists = $pdo->prepare('SELECT 1 FROM branch_products WHERE product_id = :id AND branch_id = :branch_id');
        $exists->execute([':id' => $id, ':branch_id' => $context['branch_id']]);
        if (!$exists->fetchColumn()) {
            jsonResponse(['message' => 'Product not found'], 404);
        }
    }
    $branchStatement = $pdo->prepare(
        'UPDATE branch_products SET price = :price, cost = :cost, stock = :stock
         WHERE product_id = :id AND branch_id = :branch_id'
    );
    $branchStatement->execute([
        ':price' => $values[':price'],
        ':cost' => $values[':cost'],
        ':stock' => $values[':stock'],
        ':id' => $id,
        ':branch_id' => $context['branch_id'],
    ]);
    jsonResponse(['status' => 'saved', 'id' => $id]);
} catch (PDOException $error) {
    if ($error->getCode() === '23000') {
        jsonResponse(['message' => 'A product with this id already exists'], 409);
    }
    error_log($error->getMessage());
    jsonResponse(['message' => 'Unable to save product'], 500);
} catch (Throwable $error) {
    error_log($error->getMessage());
    jsonResponse(['message' => 'Unable to process product request'], 500);
}
