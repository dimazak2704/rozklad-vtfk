package ua.vtc.rozklad.core.journal.internal.sheets;

import java.util.Arrays;

/**
 * Minimum-cost assignment (the Hungarian method with potentials, O(n²·m)) of {@code n} rows to {@code m ≥ n}
 * columns of a cost matrix. A row may also stay unassigned: the caller adds a «no match» price by passing costs
 * above its threshold and dropping such pairs afterwards.
 */
final class Hungarian {

    private Hungarian() {
    }

    /**
     * @param cost {@code cost[row][column]}, all rows of the same length; rows may outnumber columns (the matrix is
     *             transposed internally)
     * @return for every row the assigned column, or {@code -1} when the rows outnumber the columns and the row got
     *         none
     */
    static int[] assign(double[][] cost) {
        int rows = cost.length;
        if (rows == 0) {
            return new int[0];
        }
        int columns = cost[0].length;
        if (columns == 0) {
            int[] none = new int[rows];
            Arrays.fill(none, -1);
            return none;
        }
        if (rows > columns) {
            double[][] transposed = new double[columns][rows];
            for (int r = 0; r < rows; r++) {
                for (int c = 0; c < columns; c++) {
                    transposed[c][r] = cost[r][c];
                }
            }
            int[] byColumn = assign(transposed);
            int[] result = new int[rows];
            Arrays.fill(result, -1);
            for (int c = 0; c < columns; c++) {
                if (byColumn[c] >= 0) {
                    result[byColumn[c]] = c;
                }
            }
            return result;
        }
        int n = rows;
        int m = columns;
        double[] u = new double[n + 1];
        double[] v = new double[m + 1];
        int[] p = new int[m + 1];
        int[] way = new int[m + 1];
        for (int i = 1; i <= n; i++) {
            p[0] = i;
            int j0 = 0;
            double[] minv = new double[m + 1];
            Arrays.fill(minv, Double.POSITIVE_INFINITY);
            boolean[] used = new boolean[m + 1];
            do {
                used[j0] = true;
                int i0 = p[j0];
                double delta = Double.POSITIVE_INFINITY;
                int j1 = 0;
                for (int j = 1; j <= m; j++) {
                    if (!used[j]) {
                        double current = cost[i0 - 1][j - 1] - u[i0] - v[j];
                        if (current < minv[j]) {
                            minv[j] = current;
                            way[j] = j0;
                        }
                        if (minv[j] < delta) {
                            delta = minv[j];
                            j1 = j;
                        }
                    }
                }
                for (int j = 0; j <= m; j++) {
                    if (used[j]) {
                        u[p[j]] += delta;
                        v[j] -= delta;
                    } else {
                        minv[j] -= delta;
                    }
                }
                j0 = j1;
            } while (p[j0] != 0);
            do {
                int j1 = way[j0];
                p[j0] = p[j1];
                j0 = j1;
            } while (j0 != 0);
        }
        int[] result = new int[n];
        Arrays.fill(result, -1);
        for (int j = 1; j <= m; j++) {
            if (p[j] != 0) {
                result[p[j] - 1] = j - 1;
            }
        }
        return result;
    }
}
