package ua.vtc.rozklad.core.journal.internal.sheets;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Random;
import org.junit.jupiter.api.Test;

class HungarianTest {

    @Test
    void findsTheCheapestAssignment() {
        double[][] cost = {
                {4, 1, 3},
                {2, 0, 5},
                {3, 2, 2}};

        assertThat(Hungarian.assign(cost)).containsExactly(1, 0, 2);
    }

    @Test
    void leavesExtraRowsUnassignedWhenColumnsAreFewer() {
        double[][] cost = {{1}, {0}, {5}};

        assertThat(Hungarian.assign(cost)).containsExactly(-1, 0, -1);
    }

    @Test
    void handlesMoreColumnsThanRows() {
        double[][] cost = {{9, 9, 1, 9}, {9, 2, 9, 9}};

        assertThat(Hungarian.assign(cost)).containsExactly(2, 1);
    }

    @Test
    void handlesEmptyMatrices() {
        assertThat(Hungarian.assign(new double[0][0])).isEmpty();
        assertThat(Hungarian.assign(new double[2][0])).containsExactly(-1, -1);
    }

    @Test
    void matchesBruteForceOnRandomMatrices() {
        Random random = new Random(7);
        for (int run = 0; run < 200; run++) {
            int n = 1 + random.nextInt(5);
            int m = n + random.nextInt(3);
            double[][] cost = new double[n][m];
            for (int i = 0; i < n; i++) {
                for (int j = 0; j < m; j++) {
                    cost[i][j] = random.nextInt(20);
                }
            }
            int[] assignment = Hungarian.assign(cost);
            double total = 0;
            for (int i = 0; i < n; i++) {
                total += cost[i][assignment[i]];
            }
            assertThat(total).isEqualTo(best(cost, 0, new boolean[m]));
        }
    }

    private static double best(double[][] cost, int row, boolean[] used) {
        if (row == cost.length) {
            return 0;
        }
        double best = Double.MAX_VALUE;
        for (int j = 0; j < cost[row].length; j++) {
            if (!used[j]) {
                used[j] = true;
                best = Math.min(best, cost[row][j] + best(cost, row + 1, used));
                used[j] = false;
            }
        }
        return best;
    }
}
